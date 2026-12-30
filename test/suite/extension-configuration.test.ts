import * as assert from "assert";
import { workspace, WorkspaceConfiguration } from "vscode";
import {
  CONFIG_SECTION_NAME,
  ExtensionConfiguration,
} from "../../src/extension-configuration";

suite("ExtensionConfiguration", () => {
  test("applies every setting changed in one save", () => {
    const configuration = new ExtensionConfiguration(
      workspace.getConfiguration(CONFIG_SECTION_NAME),
    );
    const updated: string[] = [];
    configuration.onConfigOptionUpdated((option) => updated.push(option));

    const saved: Record<string, unknown> = {
      searchCriteria: "other/lcov.info",
      coverageThreshold: 30,
      enableDecorations: true,
      enableBranchCoverage: false,
      exclude: { legacy: true },
      showResultsIn: "both",
    };
    configuration.dispatchConfigUpdate({ affectsConfiguration: () => true }, {
      has: (option: string) => option in saved,
      get: (option: string) => saved[option],
    } as WorkspaceConfiguration);

    assert.strictEqual(configuration.searchCriteria, "other/lcov.info");
    assert.strictEqual(configuration.coverageThreshold, 30);
    assert.strictEqual(configuration.showDecorations, true);
    assert.strictEqual(configuration.showResultsIn, "both");
    assert.deepStrictEqual(updated.sort(), Object.keys(saved).sort());
  });
});
