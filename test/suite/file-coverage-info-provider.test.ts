import * as assert from "assert";
import { CancellationToken, Uri, workspace } from "vscode";
import {
  CONFIG_SECTION_NAME,
  ExtensionConfiguration,
} from "../../src/extension-configuration";
import { FileCoverageInfoProvider } from "../../src/file-coverage-info-provider";

suite("FileCoverageInfoProvider", () => {
  const file = Uri.file("/example/file.ts");

  /** The badge tooltip of a file with the given number of lines and covered lines. */
  function tooltip(found: number, hit: number, threshold = 80) {
    const configuration = new ExtensionConfiguration(
      workspace.getConfiguration(CONFIG_SECTION_NAME),
    );
    configuration.coverageThreshold = threshold;
    const provider = new FileCoverageInfoProvider(
      configuration,
      new Map([
        [
          file.fsPath,
          {
            lines: { found, hit, details: [] },
            uncoveredBranches: new Map(),
            reportedAt: 0,
          },
        ],
      ]),
    );
    const decoration = provider.provideFileDecoration(
      file,
      {} as CancellationToken,
    );
    return decoration && "tooltip" in decoration
      ? decoration.tooltip
      : undefined;
  }

  test("flags a file below the threshold without running Show first", () => {
    assert.match(tooltip(4, 3) ?? "no badge", /75% vs\. 80%/);
  });

  test("does not flag a file that meets the threshold", () => {
    assert.strictEqual(tooltip(5, 4), undefined);
  });

  test("does not flag a file without executable lines", () => {
    assert.strictEqual(tooltip(0, 0, 100), undefined);
  });
});
