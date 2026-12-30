import * as assert from "assert";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import { dirname, join } from "path";
import {
  ConfigurationTarget,
  Event,
  languages,
  RelativePattern,
  TextEditor,
  Uri,
  window,
  workspace,
} from "vscode";

/** The example project the tests run in. */
export const root = workspace.workspaceFolders![0].uri.fsPath;

export const uri = (file: string) => Uri.file(join(root, file));

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function openFile(file: string): Promise<TextEditor> {
  const document = await workspace.openTextDocument(uri(file));
  return window.showTextDocument(document, { preview: false });
}

const undoChanges: Array<() => Promise<void>> = [];

/** Writes files, or deletes the ones set to null, until restoreFiles() is called. */
export async function changeFiles(files: Record<string, string | null>) {
  for (const [file, content] of Object.entries(files)) {
    const path = join(root, file);
    const createdDir = await mkdir(dirname(path), { recursive: true });
    const original = await readFile(path).catch(() => undefined);
    undoChanges.push(() =>
      original
        ? writeFile(path, original)
        : rm(createdDir ?? path, { recursive: true, force: true }),
    );
    await (content === null ? rm(path) : writeFile(path, content));
  }
}

export async function restoreFiles() {
  for (const undo of undoChanges.splice(0).reverse()) await undo();
}

const changedSettings = new Set<string>();

/** Changes a workspace setting until restoreSettings() is called. */
export async function updateSetting(name: string, value: unknown) {
  changedSettings.add(name);
  await workspace
    .getConfiguration()
    .update(name, value, ConfigurationTarget.Workspace);
}

export async function restoreSettings() {
  for (const name of changedSettings) await updateSetting(name, undefined);
  changedSettings.clear();
}

/** Builds an lcov record from line numbers mapped to hit counts. */
export function record(file: string, hits: Record<number, number>): string {
  const lines = Object.entries(hits);
  return [
    "TN:",
    `SF:${file}`,
    ...lines.map(([line, hit]) => `DA:${line},${hit}`),
    `LF:${lines.length}`,
    `LH:${lines.filter(([, hit]) => hit > 0).length}`,
    "end_of_record",
    "",
  ].join("\n");
}

/** The first and last line of each block reported as uncovered in the Problems panel. */
export function uncoveredBlocks(file: string): Array<[number, number]> {
  return languages
    .getDiagnostics(uri(file))
    .filter(({ message }) => message.startsWith("[code-coverage]"))
    .map(({ range }) => [range.start.line + 1, range.end.line + 1]);
}

/** Resolves the next time the event fires. */
export function next(event: Event<any>): Promise<void> {
  return new Promise((resolve) => {
    const listener = event(() => {
      listener.dispose();
      resolve();
    });
  });
}

/** Changes files and waits until VS Code has noticed the last one. */
export async function changeFilesAndWait(files: Record<string, string>) {
  const watcher = workspace.createFileSystemWatcher(
    new RelativePattern(root, Object.keys(files).pop()!),
  );
  const noticed = Promise.race([
    next(watcher.onDidCreate),
    next(watcher.onDidChange),
  ]);
  await changeFiles(files);
  await noticed;
  watcher.dispose();
}

/** Waits for reloads set off by earlier file changes, so that they can't affect what follows. */
export async function settle() {
  await changeFilesAndWait({ "settle.txt": "" });
  await sleep(500);
}

/** Waits for something that depends on file system events. */
export async function eventually(check: () => boolean, description: string) {
  const deadline = Date.now() + 10000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting: ${description}`);
    await sleep(50);
  }
}
