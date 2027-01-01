import * as assert from "assert";
import {
  loadCoverage,
  reportFoldersPattern,
  searchExclude,
  splitFixedDir,
} from "../../src/load-coverage";
import {
  changeFiles,
  pretendWorkspaceFolder,
  record,
  restoreFiles,
  restoreSettings,
  updateSetting,
  uri,
} from "./helpers";

suite("loadCoverage", () => {
  teardown(async () => {
    await restoreSettings();
    await restoreFiles();
  });

  const path = (file: string) => uri(file).fsPath;

  /** What is logged while loading the reports that match a pattern. */
  async function log(searchCriteria: string): Promise<string[]> {
    const messages: string[] = [];
    await loadCoverage(searchCriteria, (message) => messages.push(message));
    return messages;
  }

  const exclude = (patterns: Record<string, unknown> | null) =>
    updateSetting("markiscodecoverage.exclude", patterns);

  test("leaves out the files that match an exclude pattern", async () => {
    const files = [
      "src/main.ts",
      "src/api.gen.ts",
      "src/old/a.ts",
      "src/old/nested/b.ts",
      "old/c.ts",
      "../old/d.ts",
    ];
    await changeFiles({
      "coverage/lcov.info": files
        .map((file) => record(file, { 1: 0 }))
        .join(""),
    });
    const load = async (patterns: Record<string, unknown> | null) => {
      await exclude(patterns);
      const loaded = await loadCoverage("coverage/*.info", () => {});
      return files.filter((file) => loaded.coverageByFile.has(path(file)));
    };

    assert.deepStrictEqual(await load({}), files);
    assert.deepStrictEqual(
      await load({
        "src/old": true, // a folder
        "**/*.gen.ts": true,
        "src/main.ts": false, // turns off a pattern from the user settings
        "old/*": { when: "$(basename).js" }, // only works in files.exclude
      }),
      ["src/main.ts", "old/c.ts", "../old/d.ts"],
    );
    assert.deepStrictEqual(await load({ "**/old": true }), [
      "src/main.ts",
      "src/api.gen.ts",
      "../old/d.ts", // patterns start at the workspace folder
    ]);
    for (const folder of ["old", "old/", "/old", "old/*", "old/**"]) {
      assert.deepStrictEqual(
        await load({ [folder]: true }),
        files.filter((file) => file !== "old/c.ts"),
        folder,
      );
    }
    assert.deepStrictEqual(await load({ "": true }), files);
    assert.deepStrictEqual(await load(null), files);
  });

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

  test("logs the files that are excluded", async () => {
    await changeFiles({
      "coverage/lcov.info":
        record("index.ts", { 1: 0 }) +
        record("a.gen.ts", { 1: 0 }) + // it doesn't matter that these don't exist
        record("b.gen.ts", { 1: 0 }) +
        record("a.gen.ts", { 2: 0 }), // from another test suite
    });
    const report = path("coverage/lcov.info");

    await exclude({ "a.*": true });
    assert.deepStrictEqual(await log("coverage/lcov.info"), [
      `Loaded 2 files from ${report}, but ${path("b.gen.ts")} doesn't exist`,
      `Excluded ${path("a.gen.ts")}`,
    ]);

    await exclude({ "*.gen.ts": true });
    assert.deepStrictEqual(await log("coverage/lcov.info"), [
      `Loaded 1 file from ${report}`,
      `Excluded 2 files, like ${path("a.gen.ts")}`,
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

suite("searchExclude", () => {
  test("leaves out dependencies and git data", () => {
    assert.strictEqual(
      searchExclude("**/lcov.info"),
      "**/{node_modules,.git}/**",
    );
  });

  test("searches a folder the pattern names", () => {
    assert.strictEqual(
      searchExclude("node_modules/pkg/lcov.info"),
      "**/.git/**",
    );
  });
});

suite("reportFoldersPattern", () => {
  test("watches the folders up to the first glob", () => {
    assert.strictEqual(
      reportFoldersPattern("coverage/lcov*.info"),
      "{coverage}",
    );
    assert.strictEqual(
      reportFoldersPattern("coverage/lcov/*.info"),
      "{coverage,coverage/lcov}",
    );
    assert.strictEqual(
      reportFoldersPattern("out/**/coverage/lcov.info"),
      "{out}",
    );
  });

  test("watches no folders when any folder could hold reports", () => {
    assert.strictEqual(reportFoldersPattern("lcov.info"), undefined);
    assert.strictEqual(reportFoldersPattern("**/lcov.info"), undefined);
  });
});

suite("splitFixedDir", () => {
  test("splits off the folders before the first glob", () => {
    assert.deepStrictEqual(splitFixedDir("coverage/lcov*.info"), {
      dir: "coverage",
      rest: "lcov*.info",
    });
    assert.deepStrictEqual(splitFixedDir("out/**/lcov.info"), {
      dir: "out",
      rest: "**/lcov.info",
    });
    assert.deepStrictEqual(splitFixedDir("**/lcov.info"), {
      dir: "",
      rest: "**/lcov.info",
    });
  });
});
