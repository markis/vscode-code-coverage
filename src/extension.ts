import { promises as fs } from "fs";
import { join, sep } from "path";
import {
  commands,
  Diagnostic,
  DiagnosticSeverity,
  Disposable,
  ExtensionContext,
  languages,
  OutputChannel,
  Range,
  RelativePattern,
  StatusBarItem,
  TextDocumentChangeEvent,
  Uri,
  window,
  workspace,
} from "vscode";
import { Coverage, getUncoveredRanges } from "./coverage-info";
import {
  CONFIG_OPTION_EXCLUDE,
  CONFIG_OPTION_SEARCH_CRITERIA,
  CONFIG_SECTION_NAME,
  ExtensionConfiguration,
} from "./extension-configuration";
import { CoverageDecorations } from "./coverage-decorations";
import { FileCoverageInfoProvider } from "./file-coverage-info-provider";
import {
  findReports,
  loadCoverage,
  reportFoldersPattern,
} from "./load-coverage";
import { TestCoverage } from "./test-coverage";
import { debounce } from "./utils";

export interface ExtensionExports {
  coverageByFile: Map<string, Coverage>;
  onCommand: (cmd: string) => Promise<void>;
  output: OutputChannel;
  statusBar: StatusBarItem;
  coverageDecorations: CoverageDecorations;
  fileCoverageInfoProvider: FileCoverageInfoProvider;
  extensionConfiguration: ExtensionConfiguration;
}

export async function activate(
  context: ExtensionContext,
): Promise<ExtensionExports> {
  const packageInfo = require(join(context.extensionPath, "package.json"));
  const diagnostics = languages.createDiagnosticCollection("coverage");
  const output = window.createOutputChannel(packageInfo.displayName);
  const statusBar = window.createStatusBarItem();
  const extensionConfiguration = new ExtensionConfiguration(
    workspace.getConfiguration(CONFIG_SECTION_NAME),
  );

  const coverageByFile = new Map<string, Coverage>();
  // Files that have changed since their report was written, so the line numbers may be off
  const editedFiles = new Set<string>();
  let reports: string[] = [];
  let watchers: Disposable[] = [];
  let lastRefresh = Promise.resolve();

  const coverageDecorations = new CoverageDecorations(
    extensionConfiguration,
    coverageByFile,
    editedFiles,
  );
  const fileCoverageInfoProvider = new FileCoverageInfoProvider(
    extensionConfiguration,
    coverageByFile,
  );
  const testCoverage = new TestCoverage(
    extensionConfiguration,
    coverageByFile,
    editedFiles,
    refresh,
  );

  // A test run can write several reports, or one report in several steps
  const [refreshSoon, refreshSoonTeardown] = debounce(refresh, 200);
  const [findNewReportsSoon, findNewReportsSoonTeardown] = debounce(
    findNewReports,
    200,
  );
  const [updateStatusBarLater, updateStatusBarLaterTeardown] = debounce(
    updateStatusBar,
    500,
  );

  context.subscriptions.push(
    diagnostics,
    output,
    statusBar,
    extensionConfiguration,
    coverageDecorations,
    fileCoverageInfoProvider,
    testCoverage,
    refreshSoonTeardown,
    findNewReportsSoonTeardown,
    updateStatusBarLaterTeardown,
    { dispose: disposeWatchers },
    window.registerFileDecorationProvider(fileCoverageInfoProvider),
    commands.registerCommand(`${packageInfo.name}.hide`, onHideCoverage),
    commands.registerCommand(`${packageInfo.name}.show`, onShowCoverage),
    extensionConfiguration.onConfigOptionUpdated((option) => {
      if (option === CONFIG_OPTION_SEARCH_CRITERIA) {
        searchReports();
      } else if (option === CONFIG_OPTION_EXCLUDE) {
        refresh();
      } else {
        render();
      }
    }),
    workspace.onDidChangeConfiguration((e) => {
      extensionConfiguration.dispatchConfigUpdate(
        e,
        workspace.getConfiguration(CONFIG_SECTION_NAME),
      );
    }),
    workspace.onDidChangeWorkspaceFolders(searchReports),
    workspace.onDidChangeTextDocument(onEdit),
    window.onDidChangeVisibleTextEditors(() => coverageDecorations.update()),
    window.onDidChangeActiveTextEditor((editor) =>
      // There is no editor for a moment when switching tabs. Hiding the item right away would
      // make it flicker.
      editor ? updateStatusBar() : updateStatusBarLater(),
    ),
  );

  // Run the main routine at activation time as well
  await searchReports();

  // Load the reports that match the search pattern, and watch for changes to them
  function searchReports() {
    disposeWatchers();
    for (const folder of workspace.workspaceFolders ?? []) {
      const reportWatcher = workspace.createFileSystemWatcher(
        new RelativePattern(folder, extensionConfiguration.searchCriteria),
      );
      reportWatcher.onDidCreate(refreshSoon);
      reportWatcher.onDidChange(refreshSoon);

      // When a folder is created, replaced or deleted, there may be no events for the files
      // in it. Only the folders that can hold reports are watched, because watching the
      // whole workspace floods the extension with events from builds, installs and agents.
      const folderPattern = reportFoldersPattern(
        extensionConfiguration.searchCriteria,
      );
      if (!folderPattern) {
        watchers.push(reportWatcher);
        continue;
      }
      const folderWatcher = workspace.createFileSystemWatcher(
        new RelativePattern(folder, folderPattern),
        false,
        true, // a folder's content changing is already covered by the report watcher
        false,
      );
      folderWatcher.onDidCreate(async ({ fsPath }) => {
        const stats = await fs.stat(fsPath).catch(() => undefined); // it may be gone
        if (stats?.isDirectory()) findNewReportsSoon();
      });
      const refreshIfReportIn = ({ fsPath }: Uri) => {
        const isInside = (report: string) =>
          report === fsPath || report.startsWith(fsPath + sep);
        if (reports.some(isInside)) refreshSoon();
      };
      folderWatcher.onDidDelete(refreshIfReportIn);

      watchers.push(reportWatcher, folderWatcher);
    }
    return refresh();
  }

  function disposeWatchers() {
    for (const watcher of watchers) watcher.dispose();
    watchers = [];
  }

  async function findNewReports() {
    // A running refresh may have searched before the new folder was there
    await lastRefresh;
    const { searchCriteria } = extensionConfiguration;
    for (const folder of workspace.workspaceFolders ?? []) {
      const found = await findReports(folder, searchCriteria);
      if (found.some((report) => !reports.includes(report))) return refresh();
    }
  }

  function log(message: string) {
    output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
  }

  function logIfHidden() {
    if (extensionConfiguration.showCoverage) return;
    log('The results are hidden until you run "Show Code Coverage"');
  }

  // Load the reports again. This waits for the previous refresh, which could otherwise
  // finish last and bring back old results.
  function refresh(): Promise<void> {
    lastRefresh = lastRefresh
      .then(async () => {
        const loaded = await loadCoverage(
          extensionConfiguration.searchCriteria,
          log,
        );
        const stillEdited = await findFilesWithoutNewerReport(
          editedFiles,
          loaded.coverageByFile,
        );

        reports = loaded.reports;
        coverageByFile.clear();
        loaded.coverageByFile.forEach((coverage, file) =>
          coverageByFile.set(file, coverage),
        );
        editedFiles.clear();
        for (const file of stillEdited) {
          editedFiles.add(file);
          if (coverageByFile.has(file)) {
            log(`${file} is newer than its report, so its results are hidden`);
          }
        }
        // The tests that wrote the reports can't have run with changes that aren't saved
        for (const { isDirty, uri } of workspace.textDocuments) {
          if (!isDirty || uri.scheme !== "file") continue;
          editedFiles.add(uri.fsPath);
          if (coverageByFile.has(uri.fsPath)) {
            log(`${uri.fsPath} has unsaved changes, so its results are hidden`);
          }
        }
        logIfHidden();
        render();
      })
      .catch((error) => {
        log(`Couldn't load the coverage reports: ${error}`);
      });
    return lastRefresh;
  }

  async function onCommand(cmd: string) {
    switch (cmd) {
      case `${packageInfo.name}.hide`:
        return onHideCoverage();
      case `${packageInfo.name}.show`:
        return onShowCoverage();
    }
  }

  async function onHideCoverage() {
    extensionConfiguration.showCoverage = false;
    logIfHidden();
    render();
  }

  async function onShowCoverage() {
    extensionConfiguration.showCoverage = true;
    await refresh();
  }

  function onEdit({ document, contentChanges }: TextDocumentChangeEvent) {
    const { scheme, fsPath } = document.uri;
    if (
      scheme !== "file" ||
      !contentChanges.length ||
      editedFiles.has(fsPath)
    ) {
      return;
    }
    editedFiles.add(fsPath);
    if (!coverageByFile.has(fsPath)) return; // it may have results after the next reload
    log(`${fsPath} was edited, so its results are hidden`);
    diagnostics.delete(document.uri);
    coverageDecorations.update();
    testCoverage.updateSoon();
  }

  function render() {
    updateDiagnostics();
    updateStatusBar();
    coverageDecorations.update();
    fileCoverageInfoProvider.updateFileDecorations();
    testCoverage.update();
  }

  // Report the uncovered lines and branches in the Problems panel
  function updateDiagnostics() {
    const outdated = new Set<string>();
    diagnostics.forEach((uri) => outdated.add(uri.fsPath));

    const { showCoverage, showResultsIn } = extensionConfiguration;
    if (showCoverage && showResultsIn !== "testCoverage") {
      coverageByFile.forEach((coverage, file) => {
        const problems = findProblems(coverage);
        if (!problems.length || editedFiles.has(file)) return;
        diagnostics.set(Uri.file(file), problems);
        outdated.delete(file);
      });
    }

    outdated.forEach((file) => diagnostics.delete(Uri.file(file)));
  }

  function findProblems(coverage: Coverage): Diagnostic[] {
    const problems = getUncoveredRanges(coverage).map(([first, last]) =>
      createProblem(first, last, first === last ? "line" : "lines"),
    );
    if (extensionConfiguration.enableBranchCoverage) {
      const { details } = coverage.lines;
      const uncoveredLines = new Set(
        details.filter(({ hit }) => hit === 0).map(({ line }) => line),
      );
      coverage.branches.forEach(({ found, hit }, line) => {
        const count = found - hit;
        // If the next line didn't run, it is the block that this line didn't enter
        if (!count || uncoveredLines.has(line + 1)) return;
        const branches = count > 1 ? `${count} branches` : "branch";
        problems.push(createProblem(line, line, branches));
      });
    }
    return problems;
  }

  function createProblem(first: number, last: number, what: string) {
    return new Diagnostic(
      new Range(first - 1, 0, last - 1, 1000),
      `[${packageInfo.name}] ${what} not covered`,
      DiagnosticSeverity.Information,
    );
  }

  // Show the coverage in the VSCode status bar at the bottom
  function updateStatusBar() {
    const file = window.activeTextEditor?.document.uri.fsPath;
    const coverage = file && coverageByFile.get(file);
    if (coverage && extensionConfiguration.showCoverage) {
      const { hit, found } = coverage.lines;
      statusBar.text = `Coverage: ${hit}/${found} lines`;
      statusBar.show();
    } else {
      statusBar.hide();
    }
  }

  // exports - accessible to tests
  return {
    coverageByFile,
    onCommand,
    output,
    statusBar,
    coverageDecorations,
    fileCoverageInfoProvider,
    extensionConfiguration,
  };
}

async function findFilesWithoutNewerReport(
  files: Set<string>,
  coverageByFile: Map<string, Coverage>,
): Promise<string[]> {
  const found: string[] = [];
  for (const file of files) {
    const reportedAt = coverageByFile.get(file)?.reportedAt ?? 0;
    const stats = await fs.stat(file).catch(() => undefined); // it may be gone
    if (stats && stats.mtimeMs > reportedAt) found.push(file);
  }
  return found;
}
