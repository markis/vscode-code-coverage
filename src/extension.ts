import { join, sep } from "path";
import {
  commands,
  Diagnostic,
  DiagnosticSeverity,
  Disposable,
  ExtensionContext,
  languages,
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
  CONFIG_OPTION_SEARCH_CRITERIA,
  CONFIG_SECTION_NAME,
  ExtensionConfiguration,
} from "./extension-configuration";
import { CoverageDecorations } from "./coverage-decorations";
import { FileCoverageInfoProvider } from "./file-coverage-info-provider";
import { loadCoverage } from "./load-coverage";
import { debounce } from "./utils";

export interface ExtensionExports {
  coverageByFile: Map<string, Coverage>;
  onCommand: (cmd: string) => Promise<void>;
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
  // Files that have changed since the reports were loaded, so the line numbers may be off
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

  // A test run can write several reports, or one report in several steps
  const [refreshSoon, refreshSoonTeardown] = debounce(refresh, 200);
  // There is no active editor for a moment when switching tabs, which would make this flicker
  const [updateStatusBarSoon, updateStatusBarSoonTeardown] = debounce(
    updateStatusBar,
    50,
  );

  context.subscriptions.push(
    diagnostics,
    output,
    statusBar,
    extensionConfiguration,
    coverageDecorations,
    fileCoverageInfoProvider,
    refreshSoonTeardown,
    updateStatusBarSoonTeardown,
    { dispose: disposeWatchers },
    window.registerFileDecorationProvider(fileCoverageInfoProvider),
    commands.registerCommand(`${packageInfo.name}.hide`, onHideCoverage),
    commands.registerCommand(`${packageInfo.name}.show`, onShowCoverage),
    extensionConfiguration.onConfigOptionUpdated((option) => {
      if (option === CONFIG_OPTION_SEARCH_CRITERIA) {
        searchReports();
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
    window.onDidChangeActiveTextEditor(() => updateStatusBarSoon()),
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

      // When a folder is deleted there are no events for the files in it
      const deleteWatcher = workspace.createFileSystemWatcher(
        new RelativePattern(folder, "**"),
        true,
        true,
      );
      deleteWatcher.onDidDelete(({ fsPath }) => {
        const isDeleted = (report: string) =>
          report === fsPath || report.startsWith(fsPath + sep);
        if (reports.some(isDeleted)) refreshSoon();
      });

      watchers.push(reportWatcher, deleteWatcher);
    }
    return refresh();
  }

  function disposeWatchers() {
    for (const watcher of watchers) watcher.dispose();
    watchers = [];
  }

  // Load the reports again. This waits for the previous refresh, which could otherwise
  // finish last and bring back old results.
  function refresh(): Promise<void> {
    lastRefresh = lastRefresh
      .then(async () => {
        const loaded = await loadCoverage(
          extensionConfiguration.searchCriteria,
          (message) => output.appendLine(message),
        );
        reports = loaded.reports;
        coverageByFile.clear();
        loaded.coverageByFile.forEach((coverage, file) =>
          coverageByFile.set(file, coverage),
        );
        // The tests that wrote the reports can't have run with changes that aren't saved
        editedFiles.clear();
        for (const { isDirty, uri } of workspace.textDocuments) {
          if (isDirty && uri.scheme === "file") editedFiles.add(uri.fsPath);
        }
        render();
      })
      .catch((error) => {
        output.appendLine(`Couldn't load the coverage reports: ${error}`);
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
      !coverageByFile.has(fsPath) ||
      editedFiles.has(fsPath)
    ) {
      return;
    }
    editedFiles.add(fsPath);
    diagnostics.delete(document.uri);
    coverageDecorations.update();
  }

  function render() {
    updateDiagnostics();
    updateStatusBar();
    coverageDecorations.update();
    fileCoverageInfoProvider.updateFileDecorations();
  }

  // Report the uncovered lines in the Problems panel
  function updateDiagnostics() {
    const outdated = new Set<string>();
    diagnostics.forEach((uri) => outdated.add(uri.fsPath));

    if (extensionConfiguration.showCoverage) {
      coverageByFile.forEach((coverage, file) => {
        const uncovered = getUncoveredRanges(coverage);
        if (!uncovered.length || editedFiles.has(file)) return;
        diagnostics.set(Uri.file(file), uncovered.map(toDiagnostic));
        outdated.delete(file);
      });
    }

    outdated.forEach((file) => diagnostics.delete(Uri.file(file)));
  }

  function toDiagnostic([first, last]: [number, number]) {
    return new Diagnostic(
      new Range(first - 1, 0, last - 1, 1000),
      `[${packageInfo.name}] ${first === last ? "line" : "lines"} not covered`,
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
    statusBar,
    coverageDecorations,
    fileCoverageInfoProvider,
    extensionConfiguration,
  };
}
