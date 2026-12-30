import {
  window,
  DecorationOptions,
  Disposable,
  Range,
  TextDocument,
  TextEditorDecorationType,
  OverviewRulerLane,
  MarkdownString,
} from "vscode";
import { ExtensionConfiguration } from "./extension-configuration";
import { Coverage, getUncoveredRanges } from "./coverage-info";

export const UNCOVERED_LINE_MESSAGE = "This line is missing code coverage.";

/**
 * @param coverage The coverage information to map to decoration options
 * @returns The decoration options for the uncovered lines in the coverage information
 * @description This method maps the coverage information to decoration options for the uncovered lines.
 * exported for testing purposes
 */
export function mapDecorationOptions(coverage: Coverage): DecorationOptions[] {
  return getUncoveredRanges(coverage).map(([first, last]) => ({
    hoverMessage: new MarkdownString(UNCOVERED_LINE_MESSAGE),
    range: new Range(first - 1, 1, last - 1, 1),
  }));
}

/**
 * @returns A new TextEditorDecorationType
 * @description Creates a new TextEditorDecorationType for uncovered lines
 * in the coverage information.
 */
function createDecorationType(): TextEditorDecorationType {
  return window.createTextEditorDecorationType({
    isWholeLine: true,
    overviewRulerLane: OverviewRulerLane.Full,
    overviewRulerColor: { id: "markiscodecoverage.colorUncoveredLineRuler" },
    backgroundColor: { id: "markiscodecoverage.colorUncoveredLineText" },
  });
}

/**
 * Highlights the uncovered lines in the open editors.
 */
export class CoverageDecorations extends Disposable {
  constructor(
    private readonly _config: ExtensionConfiguration,
    private readonly _coverageByFile: Map<string, Coverage>,
    private readonly _editedFiles: Set<string>,
    private readonly _decorationType = createDecorationType(),
  ) {
    super(() => _decorationType.dispose());
  }

  /**
   * @description Updates the highlights in every visible editor. Call this when the coverage,
   * the settings or the visible editors have changed.
   */
  public update(): void {
    for (const editor of window.visibleTextEditors) {
      editor.setDecorations(
        this._decorationType,
        this.decorationsFor(editor.document),
      );
    }
  }

  /**
   * @param document The document to highlight
   * @returns The highlights for the document's uncovered lines, if they should be shown
   */
  public decorationsFor(document: TextDocument): DecorationOptions[] {
    const { scheme, fsPath } = document.uri;
    const coverage = this._coverageByFile.get(fsPath);
    if (
      !coverage ||
      !this._config.showCoverage ||
      !this._config.showDecorations ||
      this._editedFiles.has(fsPath) ||
      scheme !== "file" // e.g. the old version of the file in a diff
    ) {
      return [];
    }
    return mapDecorationOptions(coverage);
  }
}
