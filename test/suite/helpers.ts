import * as assert from "assert";
import { mkdir, readFile, rename, rm, writeFile } from "fs/promises";
import { dirname, join, relative, sep } from "path";
import {
  CancellationToken,
  commands,
  ConfigurationTarget,
  DecorationOptions,
  Event,
  FileCoverage,
  languages,
  OutputChannel,
  Position,
  Range,
  RelativePattern,
  StatementCoverage,
  TestRun,
  TestRunRequest,
  tests,
  TextEditor,
  TextEditorDecorationType,
  Uri,
  ViewColumn,
  window,
  workspace,
  WorkspaceEdit,
} from "vscode";

/** The example project the tests run in. */
export const root = workspace.workspaceFolders![0].uri.fsPath;

export const uri = (file: string) => Uri.file(join(root, file));

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function openFile(
  file: string,
  viewColumn?: ViewColumn,
): Promise<TextEditor> {
  const document = await workspace.openTextDocument(uri(file));
  return window.showTextDocument(document, { preview: false, viewColumn });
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
        : // Windows can keep a folder locked for a moment after VS Code stops using it
          rm(createdDir ?? path, {
            recursive: true,
            force: true,
            maxRetries: 10,
          }),
    );
    await (content === null ? rm(path) : writeFile(path, content));
  }
}

/** Adds a line at the top of files, all in one edit like "Replace All", until restoreFiles() is called. */
export async function editFiles(...files: string[]) {
  const edit = new WorkspaceEdit();
  for (const file of files) {
    edit.insert(uri(file), new Position(0, 0), "// new\n");
  }
  undoChanges.push(async () => {
    for (const file of files) {
      await openFile(file);
      await commands.executeCommand("workbench.action.files.revert");
    }
    await commands.executeCommand("workbench.action.closeAllEditors");
  });
  await workspace.applyEdit(edit);
}

/** Moves a file or folder until restoreFiles() is called. */
export async function move(from: string, to: string) {
  await rename(join(root, from), join(root, to));
  undoChanges.push(() => rename(join(root, to), join(root, from)));
}

export async function restoreFiles() {
  const errors: unknown[] = [];
  for (const undo of undoChanges.splice(0).reverse()) {
    await undo().catch((error) => errors.push(error));
  }
  assert.deepStrictEqual(errors, []);
}

/**
 * Holds back the result of the next search for files, like a search that takes long, until
 * release() or restoreFiles() is called.
 */
export function holdNextSearch() {
  const original = workspace.findFiles;
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const finished = new Promise<void>((resolve) => {
    workspace.findFiles = async (...args) => {
      workspace.findFiles = original;
      const files = await original(...args);
      resolve();
      await released;
      return files;
    };
  });
  undoChanges.push(async () => {
    workspace.findFiles = original;
    release();
  });
  return { finished, release };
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

/** Records what is written to an output channel, without the time, until restoreFiles() is called. */
export function recordOutput(channel: OutputChannel): string[] {
  const original = channel.appendLine;
  const messages: string[] = [];
  channel.appendLine = (line) => {
    messages.push(line.replace(/^\[.+?\] /, ""));
    original.call(channel, line);
  };
  undoChanges.push(async () => {
    channel.appendLine = original;
  });
  return messages;
}

/**
 * Adds a folder to the ones the extension sees, until restoreFiles() is called. Adding it for
 * real could restart the extension host.
 */
export function pretendWorkspaceFolder(folder: string) {
  const original = Object.getOwnPropertyDescriptor(
    workspace,
    "workspaceFolders",
  )!;
  const folders = [
    ...workspace.workspaceFolders!,
    { uri: uri(folder), name: folder, index: 1 },
  ];
  Object.defineProperty(workspace, "workspaceFolders", {
    configurable: true,
    get: () => folders,
  });
  undoChanges.push(async () => {
    Object.defineProperty(workspace, "workspaceFolders", original);
  });
}

/**
 * Adds a folder to the workspace until restoreFiles() is called. In a window without a
 * workspace file, this would restart the extension host.
 */
export async function addWorkspaceFolder(folder: string) {
  const index = workspace.workspaceFolders!.length;
  const added = next(workspace.onDidChangeWorkspaceFolders);
  workspace.updateWorkspaceFolders(index, 0, { uri: uri(folder) });
  await added;
  undoChanges.push(async () => {
    const removed = next(workspace.onDidChangeWorkspaceFolders);
    workspace.updateWorkspaceFolders(index, 1);
    await removed;
  });
}

/** Records the patterns that files are searched with until restoreFiles() is called. */
export function recordSearches(): string[] {
  const original = workspace.findFiles;
  const patterns: string[] = [];
  workspace.findFiles = (include, ...args) => {
    patterns.push(typeof include === "string" ? include : include.pattern);
    return original(include, ...args);
  };
  undoChanges.push(async () => {
    workspace.findFiles = original;
  });
  return patterns;
}

/**
 * Builds an lcov record from line numbers mapped to hit counts, and branch entries like
 * "2,0,1,0": line 2, block 0, branch 1, taken 0 times.
 */
export function record(
  file: string,
  hits: Record<number, number>,
  branches: string[] = [],
): string {
  const lines = Object.entries(hits);
  return [
    "TN:",
    `SF:${file}`,
    ...lines.map(([line, hit]) => `DA:${line},${hit}`),
    ...branches.map((branch) => `BRDA:${branch}`),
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
    .filter(({ message }) => /^\[code-coverage\] lines? not/.test(message))
    .map(({ range }) => [range.start.line + 1, range.end.line + 1]);
}

/** The lines with branches reported as uncovered in the Problems panel. */
export function uncoveredBranches(file: string): Array<[number, string]> {
  return languages
    .getDiagnostics(uri(file))
    .filter(({ message }) => /^\[code-coverage\].* branch/.test(message))
    .map(({ range, message }) => [range.start.line + 1, message.slice(16)]);
}

/**
 * Records the blocks of lines that are highlighted in the visible editors, by file URI,
 * until restoreFiles() is called. VS Code has no API to ask for them.
 */
export function recordHighlights() {
  const highlights = new Map<string, Array<[number, number]>>();
  const original = Object.getOwnPropertyDescriptor(
    window,
    "visibleTextEditors",
  )!;
  Object.defineProperty(window, "visibleTextEditors", {
    configurable: true,
    get: () =>
      original.get!.call(window).map((editor: TextEditor) => ({
        document: editor.document,
        setDecorations(
          type: TextEditorDecorationType,
          options: DecorationOptions[],
        ) {
          editor.setDecorations(type, options);
          highlights.set(
            editor.document.uri.toString(),
            options.map(({ range }) => [
              range.start.line + 1,
              range.end.line + 1,
            ]),
          );
        },
      })),
  });
  undoChanges.push(async () => {
    Object.defineProperty(window, "visibleTextEditors", original);
  });
  return (file: Uri) => highlights.get(file.toString());
}

/**
 * Records the test runs that VS Code gets to show the coverage of, until restoreFiles() is
 * called. It has no API to ask for the coverage it shows.
 */
export function recordTestRuns() {
  interface RecordedRun {
    run: TestRun;
    request: TestRunRequest;
    persist?: boolean;
    files: Map<string, FileCoverage>;
  }
  const endedRuns: RecordedRun[] = [];
  const controllers = new Set<string>();
  const original = tests.createTestController;
  tests.createTestController = (id, label) => {
    const controller = original(id, label);
    controllers.add(id);
    const { createTestRun, dispose } = controller;
    let isDisposed = false;
    controller.createTestRun = (request, name, persist) => {
      assert.ok(!isDisposed, "the controller is already disposed");
      const run = createTestRun.call(controller, request, name, persist);
      const files = new Map<string, FileCoverage>();
      return {
        ...run,
        addCoverage(coverage) {
          files.set(relative(root, coverage.uri.fsPath), coverage);
          run.addCoverage(coverage);
        },
        end() {
          run.end();
          endedRuns.push({ run, request, persist, files });
        },
      };
    };
    controller.dispose = () => {
      isDisposed = true;
      controllers.delete(id);
      dispose.call(controller);
    };
    return controller;
  };
  undoChanges.push(async () => {
    tests.createTestController = original;
  });

  const lastRun = () => endedRuns[endedRuns.length - 1];
  return {
    controllers,
    endedRuns,

    /** The covered lines of each file in the last run, like "3 of 4". */
    files: () =>
      Object.fromEntries(
        Array.from(lastRun()?.files ?? [], ([file, { statementCoverage }]) => [
          file,
          `${statementCoverage.covered} of ${statementCoverage.total}`,
        ]),
      ),

    /** How often each line of a file ran, and how many of its branches were taken. */
    async lines(file: string) {
      const { run, request, files } = lastRun();
      const details = await request.profile!.loadDetailedCoverage!(
        run,
        files.get(file)!,
        {} as CancellationToken,
      );
      return Object.fromEntries(
        (details as StatementCoverage[]).map(
          ({ location, executed, branches }) => {
            const taken = branches.filter((branch) => branch.executed);
            return [
              (location as Range).start.line + 1,
              branches.length
                ? `${executed}, ${taken.length} of ${branches.length} branches`
                : `${executed}`,
            ];
          },
        ),
      );
    },
  };
}

/** Pretends that VS Code started this many seconds ago, until restoreFiles() is called. */
export function pretendUptime(seconds: number) {
  const original = process.uptime;
  process.uptime = () => seconds;
  undoChanges.push(async () => {
    process.uptime = original;
  });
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

/** Changes files and waits until VS Code has noticed the last one, or a new folder it is in. */
export async function changeFilesAndWait(files: Record<string, string>) {
  const last = uri(Object.keys(files).pop()!).fsPath;
  const watcher = workspace.createFileSystemWatcher(
    new RelativePattern(root, "**"),
  );
  const noticed = new Promise<void>((resolve) => {
    const check = ({ fsPath }: Uri) => {
      if (last === fsPath || last.startsWith(fsPath + sep)) resolve();
    };
    watcher.onDidCreate(check);
    watcher.onDidChange(check);
  });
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
