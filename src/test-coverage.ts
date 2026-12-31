import {
  BranchCoverage,
  FileCoverage,
  Range,
  StatementCoverage,
  TestController,
  TestCoverageCount,
  TestRunProfile,
  TestRunProfileKind,
  TestRunRequest,
  tests,
  Uri,
} from "vscode";
import { BranchCounts, Coverage } from "./coverage-info";
import { ExtensionConfiguration } from "./extension-configuration";

/**
 * While VS Code is starting, it ignores coverage, or shows it without the percentages in the
 * Explorer. In version 1.90, they are then missing until it restarts. The parts that show the
 * coverage are started within about 7 seconds.
 */
const STARTUP_SECONDS = 10;

/**
 * Shows the results the way VS Code shows the coverage of a test run: with percentages in the
 * Explorer, marks in the margin of the editors, and a Test Coverage view.
 */
export class TestCoverage {
  private _controller?: TestController;
  private _profile?: TestRunProfile;
  private _hasShownCoverage = false;
  private _timer?: NodeJS.Timeout;

  constructor(
    private readonly _configuration: ExtensionConfiguration,
    private readonly _coverageByFile: Map<string, Coverage>,
    private readonly _editedFiles: Set<string>,
    private readonly _loadReports: () => Promise<void>,
  ) {}

  public dispose(): void {
    clearTimeout(this._timer);
    this._removeController();
  }

  /** Call this when a file was edited. A single command can edit many files. */
  public updateSoon(): void {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.update(), 200);
  }

  /**
   * Call this when the coverage or the settings have changed. Each call creates a test run, and
   * VS Code keeps the coverage of old runs in memory.
   */
  public update(): void {
    clearTimeout(this._timer);
    const { showCoverage, showResultsIn } = this._configuration;
    const isEnabled =
      showCoverage && ["testCoverage", "both"].includes(showResultsIn);
    const coverageByFile = isEnabled ? this._coverageByFile : new Map();
    // A run without coverage also removes the coverage of other extensions
    if (coverageByFile.size || this._hasShownCoverage) {
      const remaining = STARTUP_SECONDS - process.uptime();
      if (remaining > 0) {
        this._timer = setTimeout(() => this.update(), remaining * 1000);
        return;
      }

      const controller = this._controller ?? this._createController();
      const preserveFocus = true;
      const request = new TestRunRequest(
        undefined,
        undefined,
        this._profile,
        false,
        preserveFocus,
      );
      this._run(controller, request, coverageByFile);
    }
    if (!isEnabled) this._removeController();
  }

  /** VS Code shows the coverage of a run when it ends, and removes it if the run has none. */
  private _run(
    controller: TestController,
    request: TestRunRequest,
    coverageByFile: Map<string, Coverage>,
  ): void {
    const persist = false;
    const testRun = controller.createTestRun(request, undefined, persist);
    coverageByFile.forEach(({ lines: { hit, found } }, file) =>
      testRun.addCoverage(
        new FileCoverage(Uri.file(file), new TestCoverageCount(hit, found)),
      ),
    );
    testRun.end();
    this._hasShownCoverage = coverageByFile.size > 0;
  }

  // This adds the Testing view, so it only exists while the setting is used. It stays if the
  // reports are gone, because some tools delete them before each run.
  private _createController(): TestController {
    const controller = tests.createTestController(
      "markis.code-coverage",
      "Code Coverage",
    );
    this._profile = controller.createRunProfile(
      "Load Coverage Reports",
      TestRunProfileKind.Coverage,
      async (request) => {
        await this._loadReports();
        // That showed the results already, but VS Code removes them if its own request has none
        if (this._controller === controller) {
          this._run(controller, request, this._coverageByFile);
        }
      },
    );
    this._profile.loadDetailedCoverage = async (_run, { uri }) =>
      this._getDetails(uri.fsPath);
    this._controller = controller;
    return controller;
  }

  private _removeController(): void {
    this._controller?.dispose();
    this._controller = undefined;
  }

  private _getDetails(file: string): StatementCoverage[] {
    const coverage = this._coverageByFile.get(file);
    // The lines of an edited file may no longer match the report
    if (!coverage || this._editedFiles.has(file)) return [];

    const branchesByLine = new Map(
      this._configuration.enableBranchCoverage ? coverage.branches : [],
    );
    const details = coverage.lines.details.map(({ line, hit }) => {
      const branches = branchesByLine.get(line);
      branchesByLine.delete(line);
      return createDetail(line, hit, branches);
    });
    // The later lines of a statement can have branches without being listed as lines
    branchesByLine.forEach((branches, line) =>
      details.push(createDetail(line, true, branches)),
    );
    return details;
  }
}

function createDetail(
  line: number,
  executed: number | boolean,
  { found, hit }: BranchCounts = { found: 0, hit: 0 },
): StatementCoverage {
  return new StatementCoverage(
    executed,
    new Range(line - 1, 0, line - 1, 1000),
    Array.from({ length: found }, (_, i) => new BranchCoverage(i < hit)),
  );
}
