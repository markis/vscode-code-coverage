import {
  CancellationToken,
  Disposable,
  EventEmitter,
  FileDecoration,
  FileDecorationProvider,
  ProviderResult,
  ThemeColor,
  Uri,
} from "vscode";
import { ExtensionConfiguration } from "./extension-configuration";
import { Coverage } from "./coverage-info";

const FILE_DECORATION_BADGE = "<%";
const FILE_DECORATION_TOOLTIP_PRELUDE = "Insufficient Code Coverage:";

/**
 * @param coverage The coverage data for a file
 * @returns The percentage of lines that are covered. A file without executable lines has nothing left to cover.
 */
function calculateCoveragePercent(coverage: Coverage): number {
  const { hit, found } = coverage.lines;
  return found ? Math.floor((hit / found) * 100) : 100;
}

/**
 * This class provides file decorations for the Explore View based on code coverage.
 */
export class FileCoverageInfoProvider
  extends Disposable
  implements FileDecorationProvider
{
  constructor(
    private readonly _configuration: ExtensionConfiguration,
    private readonly _coverageByFile: Map<string, Coverage>,
    private readonly _fileDecorationsEmitter = new EventEmitter<undefined>(),
    public readonly onDidChangeFileDecorations = _fileDecorationsEmitter.event,
  ) {
    super(() => _fileDecorationsEmitter.dispose());
  }

  /**
   * @description Asks VSCode to request the decorations of all files again. Call this when
   * the coverage or the settings have changed.
   */
  public updateFileDecorations(): void {
    this._fileDecorationsEmitter.fire(undefined);
  }

  /**
   * @param uri The file to decorate
   * @param _token
   * @returns The decoration to apply to the file
   * @description This method is called by VSCode to decorate a file in the Explore View.
   */
  public provideFileDecoration(
    uri: Uri,
    _token: CancellationToken,
  ): ProviderResult<FileDecoration> {
    const { showCoverage, coverageThreshold } = this._configuration;
    const coverage = this._coverageByFile.get(uri.fsPath);
    if (!showCoverage || !coverage) return;

    const percentCovered = calculateCoveragePercent(coverage);
    if (percentCovered < coverageThreshold) {
      return new FileDecoration(
        FILE_DECORATION_BADGE,
        `${FILE_DECORATION_TOOLTIP_PRELUDE} ${percentCovered}% vs. ${coverageThreshold}%.`,
        new ThemeColor("markiscodecoverage.insufficientCoverageForeground"),
      );
    }
  }
}
