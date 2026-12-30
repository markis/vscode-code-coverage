import {
  ConfigurationChangeEvent,
  Disposable,
  EventEmitter,
  WorkspaceConfiguration,
} from "vscode";

export const CONFIG_SECTION_NAME = "markiscodecoverage";
export const CONFIG_OPTION_ENABLE_ON_STARTUP = "enableOnStartup";
export const CONFIG_OPTION_SEARCH_CRITERIA = "searchCriteria";
export const CONFIG_OPTION_COVERAGE_THRESHOLD = "coverageThreshold";
export const CONFIG_OPTION_SHOW_DECORATIONS = "enableDecorations";
export const CONFIG_OPTION_BRANCH_COVERAGE = "enableBranchCoverage";
export const CONFIG_OPTION_EXCLUDE = "exclude"; // each workspace folder can have its own
export const CONFIG_OPTION_SHOW_RESULTS_IN = "showResultsIn";

export const DEFAULT_SEARCH_CRITERIA = "coverage/lcov*.info";
export const DEFAULT_CODE_COVERAGE_THRESHOLD = 80;
export const DEFAULT_SHOW_RESULTS_IN = "problems";

export class ExtensionConfiguration extends Disposable {
  private readonly _onConfigOptionUpdated = new EventEmitter<string>();
  private _isDisposed = false;
  private _showCoverage = true;
  private _searchCriteria = "";
  private _coverageThreshold = 0;
  private _showDecorations = false;
  private _enableBranchCoverage = true;
  private _showResultsIn = DEFAULT_SHOW_RESULTS_IN;

  constructor(config: WorkspaceConfiguration) {
    // use dummy function for callOnDispose since dispose() will be overrided
    super(() => true);

    this.showCoverage =
      !config.has(CONFIG_OPTION_ENABLE_ON_STARTUP) ||
      (config.get(CONFIG_OPTION_ENABLE_ON_STARTUP) ?? true);

    const configSearchCriteria =
      config.has(CONFIG_OPTION_SEARCH_CRITERIA) &&
      config.get(CONFIG_OPTION_SEARCH_CRITERIA);
    this.searchCriteria =
      configSearchCriteria && typeof configSearchCriteria === "string"
        ? configSearchCriteria
        : DEFAULT_SEARCH_CRITERIA;

    this.coverageThreshold =
      config.get(CONFIG_OPTION_COVERAGE_THRESHOLD) ??
      DEFAULT_CODE_COVERAGE_THRESHOLD;

    this.showDecorations = config.get(CONFIG_OPTION_SHOW_DECORATIONS, false);
    this.enableBranchCoverage = config.get(CONFIG_OPTION_BRANCH_COVERAGE, true);
    this.showResultsIn = config.get(
      CONFIG_OPTION_SHOW_RESULTS_IN,
      DEFAULT_SHOW_RESULTS_IN,
    );
  }

  public override dispose(): void {
    if (!this._isDisposed) {
      this._onConfigOptionUpdated.dispose();

      this._isDisposed = true;
    }
  }

  public onConfigOptionUpdated(listener: (e: string) => any): Disposable {
    this._checkDisposed();
    return this._onConfigOptionUpdated.event(listener);
  }

  get showCoverage() {
    this._checkDisposed();
    return this._showCoverage;
  }
  set showCoverage(value: boolean) {
    this._checkDisposed();
    this._showCoverage = value;
  }

  get showDecorations() {
    this._checkDisposed();
    return this._showDecorations;
  }
  set showDecorations(value: boolean) {
    this._checkDisposed();
    this._showDecorations = value;
  }

  get enableBranchCoverage() {
    this._checkDisposed();
    return this._enableBranchCoverage;
  }
  set enableBranchCoverage(value: boolean) {
    this._checkDisposed();
    this._enableBranchCoverage = value;
  }

  /** Either "problems", "testCoverage" or "both" */
  get showResultsIn() {
    this._checkDisposed();
    return this._showResultsIn;
  }
  set showResultsIn(value: string) {
    this._checkDisposed();
    this._showResultsIn = value;
  }

  get searchCriteria() {
    this._checkDisposed();
    return this._searchCriteria;
  }
  set searchCriteria(value: string) {
    this._checkDisposed();
    this._searchCriteria = value;
  }

  get coverageThreshold() {
    this._checkDisposed();
    return this._coverageThreshold;
  }
  set coverageThreshold(value: number) {
    this._checkDisposed();
    this._coverageThreshold = value;
  }

  dispatchConfigUpdate(
    evtSrc: ConfigurationChangeEvent,
    latestSnapshot: WorkspaceConfiguration,
  ): void {
    this._checkDisposed();

    if (this._hasBeenUpdated(evtSrc, CONFIG_OPTION_SEARCH_CRITERIA)) {
      const configSearchCriteria =
        latestSnapshot.has(CONFIG_OPTION_SEARCH_CRITERIA) &&
        latestSnapshot.get(CONFIG_OPTION_SEARCH_CRITERIA);
      this.searchCriteria =
        configSearchCriteria && typeof configSearchCriteria === "string"
          ? configSearchCriteria
          : this.searchCriteria;

      this._onConfigOptionUpdated.fire(CONFIG_OPTION_SEARCH_CRITERIA);
    }
    if (this._hasBeenUpdated(evtSrc, CONFIG_OPTION_COVERAGE_THRESHOLD)) {
      this.coverageThreshold =
        latestSnapshot.get(CONFIG_OPTION_COVERAGE_THRESHOLD) ??
        this.coverageThreshold;

      this._onConfigOptionUpdated.fire(CONFIG_OPTION_COVERAGE_THRESHOLD);
    }
    if (this._hasBeenUpdated(evtSrc, CONFIG_OPTION_SHOW_DECORATIONS)) {
      this.showDecorations = latestSnapshot.get(
        CONFIG_OPTION_SHOW_DECORATIONS,
        this.showDecorations,
      );

      this._onConfigOptionUpdated.fire(CONFIG_OPTION_SHOW_DECORATIONS);
    }
    if (this._hasBeenUpdated(evtSrc, CONFIG_OPTION_BRANCH_COVERAGE)) {
      this.enableBranchCoverage = latestSnapshot.get(
        CONFIG_OPTION_BRANCH_COVERAGE,
        this.enableBranchCoverage,
      );

      this._onConfigOptionUpdated.fire(CONFIG_OPTION_BRANCH_COVERAGE);
    }
    if (this._hasBeenUpdated(evtSrc, CONFIG_OPTION_EXCLUDE)) {
      this._onConfigOptionUpdated.fire(CONFIG_OPTION_EXCLUDE);
    }
    if (this._hasBeenUpdated(evtSrc, CONFIG_OPTION_SHOW_RESULTS_IN)) {
      this.showResultsIn = latestSnapshot.get(
        CONFIG_OPTION_SHOW_RESULTS_IN,
        this.showResultsIn,
      );

      this._onConfigOptionUpdated.fire(CONFIG_OPTION_SHOW_RESULTS_IN);
    }
  }

  private _hasBeenUpdated(
    evtSrc: ConfigurationChangeEvent,
    optionName: string,
  ): boolean {
    return evtSrc.affectsConfiguration(`${CONFIG_SECTION_NAME}.${optionName}`);
  }

  private _checkDisposed() {
    if (this._isDisposed) {
      throw new Error("illegal state - object is disposed");
    }
  }
}
