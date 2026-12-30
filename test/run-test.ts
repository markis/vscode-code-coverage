import { cp, mkdtemp, realpath, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";

import { runTests } from "@vscode/test-electron";

async function main() {
  // The folder containing the Extension Manifest package.json
  const extensionDevelopmentPath = resolve(__dirname, "../../");

  // The tests change files and settings, so they run in a copy of the example project.
  // Opening it as a .code-workspace lets them add folders without a window reload.
  const tempDir = await realpath(
    await mkdtemp(join(tmpdir(), "code-coverage-")),
  );
  const workspaceFile = join(tempDir, "example.code-workspace");

  try {
    await cp(
      join(extensionDevelopmentPath, "example"),
      join(tempDir, "example"),
      { recursive: true },
    );
    await writeFile(
      workspaceFile,
      JSON.stringify({ folders: [{ path: "example" }] }),
    );

    // Download VS Code, unzip it and run the integration tests
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath: resolve(__dirname, "./suite/"),
      launchArgs: [workspaceFile],
      timeout: 60000,
    });
  } catch (err) {
    console.error(err);
    console.error("Failed to run tests");
    process.exitCode = 1;
  } finally {
    await rm(tempDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

main();
