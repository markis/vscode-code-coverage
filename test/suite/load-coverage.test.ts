import * as assert from "assert";
import { loadCoverage } from "../../src/load-coverage";
import {
  changeFiles,
  pretendWorkspaceFolder,
  record,
  restoreFiles,
  uri,
} from "./helpers";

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

    pretendWorkspaceFolder("other");
    assert.deepStrictEqual(await log("nothing/*.info"), [
      `No reports match nothing/*.info in ${path("")}, ${path("other")}`,
    ]);
  });

  test("logs that a report is empty", async () => {
    await changeFiles({ "coverage/lcov.info": "" });

    assert.deepStrictEqual(await log("coverage/lcov.info"), [
      `${path("coverage/lcov.info")} has no coverage data`,
    ]);
  });

  test("logs how many files don't exist", async () => {
    const files = Array.from({ length: 60 }, (_, i) => `src/${i}.ts`);
    const old = path(files[0]);
    const logFiles = async (...files: string[]) => {
      const records = files.map((file) => record(file, { 1: 0 }));
      await changeFiles({ "coverage/lcov.info": records.join("") });
      const [message] = await log("coverage/lcov.info");
      return message.replace(path("coverage/lcov.info"), "report");
    };

    assert.strictEqual(
      await logFiles("index.ts", files[0]),
      `Loaded 2 files from report, but ${old} doesn't exist`,
    );
    assert.strictEqual(
      await logFiles("index.ts", files[0], files[1]),
      `Loaded 3 files from report, but 2 of them don't exist, like ${old}`,
    );
    assert.strictEqual(
      await logFiles("index.ts", ...files),
      "Loaded 61 files from report, but 49 of the first 50 don't exist, " +
        `like ${old}`,
    );
  });

  test("logs which packages a report could belong to", async () => {
    // The package of a report is remembered, so don't use the path of a report in another test
    await changeFiles({
      "packages/a/src/main.ts": "export {};\n",
      "packages/b/src/main.ts": "export {};\n",
      "reports/packages.info": record("src/main.ts", { 1: 0 }),
    });

    const report = path("reports/packages.info");
    assert.deepStrictEqual(await log("reports/packages.info"), [
      `${report} could belong to ${path("packages/a")} or ${path("packages/b")}`,
      `Loaded 1 file from ${report}, but ${path("src/main.ts")} doesn't exist`,
    ]);
  });

  test("does not log packages that have few of the files", async () => {
    await changeFiles({
      "packages/a/src/main.ts": "export {};\n",
      "packages/b/src/main.ts": "export {};\n",
      "reports/packages.info":
        record("src/main.ts", { 1: 0 }) + record("src/old.ts", { 1: 0 }),
    });

    assert.deepStrictEqual(await log("reports/packages.info"), [
      `Loaded 2 files from ${path("reports/packages.info")}, ` +
        `but 2 of them don't exist, like ${path("src/main.ts")}`,
    ]);
  });
});
