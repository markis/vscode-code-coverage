import * as assert from "assert";
import { loadCoverage } from "../../src/load-coverage";
import { changeFiles, record, restoreFiles, uri } from "./helpers";

suite("loadCoverage", () => {
  teardown(restoreFiles);

  const path = (file: string) => uri(file).fsPath;

  /** What is logged while loading the reports that match a pattern. */
  async function log(searchCriteria: string): Promise<string[]> {
    const messages: string[] = [];
    await loadCoverage(searchCriteria, (message) => messages.push(message));
    return messages;
  }

  test("logs the reports it uses", async () => {
    await changeFiles({
      "coverage/lcov.info":
        record("index.ts", { 1: 0 }) +
        record("test.ts", { 1: 0 }) +
        record("index.ts", { 2: 0 }), // from another test suite
    });

    assert.deepStrictEqual(await log("coverage/lcov.info"), [
      `Loaded 2 files from ${path("coverage/lcov.info")}`,
    ]);
  });

  test("logs that no report matches the pattern", async () => {
    assert.deepStrictEqual(await log("nothing/*.info"), [
      `No reports match nothing/*.info in ${path("")}`,
    ]);
  });

  test("logs that a report is empty", async () => {
    await changeFiles({ "coverage/lcov.info": "" });

    assert.deepStrictEqual(await log("coverage/lcov.info"), [
      `${path("coverage/lcov.info")} has no coverage data`,
    ]);
  });

  test("logs a file that doesn't exist", async () => {
    await changeFiles({
      "coverage/lcov.info":
        record("index.ts", { 1: 0 }) +
        record("src/old.ts", { 1: 0 }) +
        record("src/older.ts", { 1: 0 }),
    });

    assert.deepStrictEqual(await log("coverage/lcov.info"), [
      `Loaded 3 files from ${path("coverage/lcov.info")}, ` +
        `but files like ${path("src/old.ts")} don't exist`,
    ]);
  });

  test("logs which packages a report could belong to", async () => {
    await changeFiles({
      "packages/a/src/main.ts": "export {};\n",
      "packages/b/src/main.ts": "export {};\n",
      "reports/lcov.info": record("src/main.ts", { 1: 0 }),
    });

    const report = path("reports/lcov.info");
    assert.deepStrictEqual(await log("reports/lcov.info"), [
      `${report} could belong to ${path("packages/a")} or ${path("packages/b")}`,
      `Loaded 1 file from ${report}, ` +
        `but files like ${path("src/main.ts")} don't exist`,
    ]);
  });

  test("does not log packages that have few of the files", async () => {
    await changeFiles({
      "packages/a/src/main.ts": "export {};\n",
      "packages/b/src/main.ts": "export {};\n",
      "reports/lcov.info":
        record("src/main.ts", { 1: 0 }) + record("src/old.ts", { 1: 0 }),
    });

    assert.deepStrictEqual(await log("reports/lcov.info"), [
      `Loaded 2 files from ${path("reports/lcov.info")}, ` +
        `but files like ${path("src/main.ts")} don't exist`,
    ]);
  });
});
