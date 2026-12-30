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
    };
    configuration.dispatchConfigUpdate({ affectsConfiguration: () => true }, {
      has: (option: string) => option in saved,
      get: (option: string) => saved[option],
    } as WorkspaceConfiguration);

    assert.strictEqual(configuration.searchCriteria, "other/lcov.info");
    assert.strictEqual(configuration.coverageThreshold, 30);
    assert.strictEqual(configuration.showDecorations, true);
    assert.deepStrictEqual(configuration.exclude, { legacy: true });
    assert.deepStrictEqual(updated.sort(), Object.keys(saved).sort());
  });

  test("has no exclude patterns if the setting is null", () => {
    const config = {
      has: () => true,
      get: () => null,
    } as unknown as WorkspaceConfiguration;
    const configuration = new ExtensionConfiguration(config);
    assert.deepStrictEqual(configuration.exclude, {});

    configuration.exclude = { legacy: true };
    configuration.dispatchConfigUpdate(
      { affectsConfiguration: () => true },
      config,
    );
    assert.deepStrictEqual(configuration.exclude, {});
  });
});
