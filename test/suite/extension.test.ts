import * as assert from "assert";
import { chmod, rm, utimes } from "fs/promises";
import { join } from "path";
import {
  CancellationToken,
  commands,
  EventEmitter,
  extensions,
  Position,
  StatusBarItem,
  TestRunRequest,
  Uri,
  ViewColumn,
  window,
  workspace,
} from "vscode";
import { ExtensionExports } from "../../src/extension";
import {
  addWorkspaceFolder,
  changeFiles,
  changeFilesAndWait,
  editFiles,
  eventually,
  holdNextSearch,
  move,
  next,
  openFile,
  pretendUptime,
  record,
  recordHighlights,
  recordOutput,
  recordSearches,
  recordTestRuns,
  restoreFiles,
  restoreSettings,
  root,
  settle,
  sleep,
  uncoveredBlocks,
  uncoveredBranches,
  updateSetting,
  uri,
} from "./helpers";

suite("code-coverage", function () {
  this.timeout(30000);

  let extension: ExtensionExports;
  let logged: string[];

  const show = () => commands.executeCommand("code-coverage.show");
  const hide = () => commands.executeCommand("code-coverage.hide");
  const badge = (file: string) =>
    extension.fileCoverageInfoProvider.provideFileDecoration(
      uri(file),
      {} as CancellationToken,
    );
  const nextBadgeRefresh = () =>
    next(extension.fileCoverageInfoProvider.onDidChangeFileDecorations);

  suiteSetup(async () => {
    // Copying or checking out the example can leave its report older than its source files
    const now = new Date();
    await utimes(join(root, "coverage/lcov.info"), now, now);
  });

  setup(async () => {
    extension = await extensions
      .getExtension("markis.code-coverage")!
      .activate();
    logged = recordOutput(extension.output);
    await openFile("index.ts");
    await show();
  });

  teardown(async function () {
    // This can explain a failure that is hard to repeat
    if (this.currentTest?.isFailed()) console.log(logged.join("\n"));
    await commands.executeCommand("workbench.action.files.revert");
    await commands.executeCommand("workbench.action.closeAllEditors");
    await restoreSettings();
    await restoreFiles();
  });

  test("reports uncovered lines", () => {
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
  });

  test("shows the covered line count in the status bar", async () => {
    await eventually(
      () => extension.statusBar.text === "Coverage: 3/4 lines",
      "status bar text",
    );
  });

  test("does not hide the status bar item while switching tabs", async function () {
    this.retries(2); // a very busy computer can take too long to switch
    const calls = recordVisibility(extension.statusBar);

    // There is no active editor in between. This is what a slow switch looks like.
    await commands.executeCommand("workbench.action.closeActiveEditor");
    await sleep(100);
    await openFile("test.ts");

    assert.strictEqual(extension.statusBar.text, "Coverage: 3/3 lines");
    assert.ok(!calls.includes("hide"), calls.join());
  });

  test("hides the status bar item after the last editor is closed", async () => {
    const calls = recordVisibility(extension.statusBar);

    await commands.executeCommand("workbench.action.closeAllEditors");

    await eventually(() => calls.pop() === "hide", "status bar item hidden");
  });

  test("Hide removes the results and Show brings them back", async () => {
    await hide();
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);

    await show();
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
  });

  test("Hide stays in effect after switching tabs", async () => {
    const highlights = recordHighlights();
    await updateSetting("markiscodecoverage.enableDecorations", true);
    await eventually(
      () => highlights(uri("index.ts"))?.length === 1,
      "initial highlight",
    );
    const calls = recordVisibility(extension.statusBar);

    await hide();
    assert.deepStrictEqual(highlights(uri("index.ts")), []);
    await openFile("test.ts");
    await openFile("index.ts");
    await sleep(300);

    assert.deepStrictEqual(
      {
        problems: uncoveredBlocks("index.ts"),
        highlights: highlights(uri("index.ts")),
        badge: badge("index.ts"),
        statusBar: calls.pop(),
      },
      {
        problems: [],
        highlights: [],
        badge: undefined,
        statusBar: "hide",
      },
    );
  });

  test("highlights the uncovered lines in every visible editor", async () => {
    await changeFiles({
      "coverage/lcov.info":
        record("index.ts", { 5: 1, 6: 0 }) + record("test.ts", { 1: 0, 2: 0 }),
    });
    await show();
    assert.deepStrictEqual(uncoveredBlocks("test.ts"), [[1, 2]]);
    const highlights = recordHighlights();
    await updateSetting("markiscodecoverage.enableDecorations", true);
    await settle(); // so that only opening the editor can add its highlights

    await openFile("test.ts", ViewColumn.Two);
    await eventually(
      () => highlights(uri("test.ts"))?.length === 1,
      "highlight in the second editor",
    );

    assert.deepStrictEqual(highlights(uri("index.ts")), [[6, 6]]);
    assert.deepStrictEqual(highlights(uri("test.ts")), [[1, 2]]);
  });

  test("clears a file's results once it is edited", async () => {
    await settle();
    const highlights = recordHighlights();
    await updateSetting("markiscodecoverage.enableDecorations", true);
    const editor = await openFile("index.ts");
    await eventually(
      () => highlights(uri("index.ts"))?.length === 1,
      "initial highlight",
    );

    await editor.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));
    await sleep(300);

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
    assert.deepStrictEqual(highlights(uri("index.ts")), []);
  });

  test("keeps an edited file's results hidden until it has a newer report", async () => {
    await changeFiles({
      "edited.ts": "export {};\n",
      "coverage/lcov.info": record("edited.ts", { 1: 0 }),
    });
    await show();
    const editor = await openFile("edited.ts");
    await editor.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));
    await editor.document.save();

    await changeFiles({
      "coverage/lcov-other.info": record("test.ts", { 1: 0 }),
    });
    await show();
    assert.deepStrictEqual(uncoveredBlocks("test.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("edited.ts"), []);

    await changeFiles({ "coverage/lcov.info": record("edited.ts", { 2: 0 }) });
    await show();
    assert.deepStrictEqual(uncoveredBlocks("edited.ts"), [[2, 2]]);
  });

  test("keeps an unsaved file's results hidden when a report changes", async () => {
    await settle();
    const editor = await openFile("index.ts");
    await editor.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));

    await changeFiles({
      "coverage/lcov.info":
        record("index.ts", { 1: 0 }) + record("test.ts", { 1: 0 }),
    });
    await eventually(
      () => uncoveredBlocks("test.ts").length === 1,
      "new report loaded",
    );

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
  });

  test("logs whose results stay hidden after a reload", async () => {
    await changeFiles({
      "edited.ts": "export {};\n",
      "other.ts": "export {};\n",
      "coverage/lcov.info": record("edited.ts", { 1: 0 }),
    });
    await settle();
    const { fsPath } = uri("edited.ts");
    const output = recordOutput(extension.output);
    const reload = async () => {
      output.length = 0;
      await show();
      return Array.from(new Set(output)); // there may be more than one reload
    };
    const loaded = `Loaded 1 file from ${uri("coverage/lcov.info").fsPath}`;

    const other = await openFile("other.ts"); // it has no results to hide
    await other.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));
    assert.deepStrictEqual(await reload(), [loaded]);
    await other.document.save();
    assert.deepStrictEqual(await reload(), [loaded]);

    const editor = await openFile("edited.ts");
    await editor.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));
    assert.deepStrictEqual(await reload(), [
      loaded,
      `${fsPath} has unsaved changes, so its results are hidden`,
    ]);

    await editor.document.save();
    assert.deepStrictEqual(await reload(), [
      loaded,
      `${fsPath} is newer than its report, so its results are hidden`,
    ]);
  });

  test("logs that an edited file's results are hidden", async () => {
    await changeFiles({ "other.ts": "export {};\n" }); // it has no results
    const output = recordOutput(extension.output);

    for (const file of ["other.ts", "index.ts", "index.ts"]) {
      const editor = await openFile(file);
      await editor.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));
    }

    assert.deepStrictEqual(
      output.filter((message) => message.includes("edited")),
      [`${uri("index.ts").fsPath} was edited, so its results are hidden`],
    );
  });

  test("logs that all results are hidden", async () => {
    const hidden = 'The results are hidden until you run "Show Code Coverage"';
    const output = recordOutput(extension.output);
    await hide();
    assert.ok(output.includes(hidden));

    output.length = 0;
    await updateSetting("markiscodecoverage.searchCriteria", "nothing/*.info");
    await eventually(() => output.includes(hidden), "message after a reload");
  });

  test("does not confuse a file with its old version in a diff", async () => {
    await settle();
    const highlights = recordHighlights();
    await updateSetting("markiscodecoverage.enableDecorations", true);
    const { document } = await openFile("index.ts");
    // Like git: documents, this one has the path of the file but another scheme
    let content = "old";
    const contentChange = new EventEmitter<Uri>();
    const provider = workspace.registerTextDocumentContentProvider("old", {
      onDidChange: contentChange.event,
      provideTextDocumentContent: () => content,
    });
    const oldVersion = await workspace.openTextDocument(
      document.uri.with({ scheme: "old" }),
    );
    await window.showTextDocument(oldVersion, ViewColumn.Two);
    content = "older";
    contentChange.fire(oldVersion.uri);
    await eventually(() => oldVersion.getText() === content, "content change");
    provider.dispose();
    await sleep(300);

    assert.deepStrictEqual(highlights(oldVersion.uri), []);
    assert.deepStrictEqual(highlights(document.uri), [[6, 6]]);
  });

  test("applies a new coverageThreshold to the explorer badges", async () => {
    assert.ok(badge("index.ts"), "75% is below the default threshold");

    const refreshed = nextBadgeRefresh();
    await updateSetting("markiscodecoverage.coverageThreshold", 75);
    await refreshed;

    assert.strictEqual(badge("index.ts"), undefined);
  });

  const brokenReports: Record<string, string> = {
    "is empty": "",
    "has a line number of 0": record("test.ts", { 0: 0 }),
    "points past the end of the open file": record("index.ts", { 500: 0 }),
  };
  Object.entries(brokenReports).forEach(([problem, broken]) => {
    test(`loads the other reports when one ${problem}`, async () => {
      await changeFiles({
        "coverage/lcov.info": record("index.ts", { 2: 0 }),
        "coverage/lcov-broken.info": broken,
      });
      await show();

      assert.deepStrictEqual(uncoveredBlocks("index.ts")[0], [2, 2]);
    });
  });

  test("loads the other reports when one can't be read", async function () {
    // Windows has no permission to take away, and root doesn't need it
    const isRoot = process.getuid?.() === 0;
    if (process.platform === "win32" || isRoot) return this.skip();
    await changeFiles({
      "coverage/lcov.info": record("index.ts", { 2: 0 }),
      "coverage/lcov-locked.info": record("test.ts", { 1: 0 }),
    });
    await chmod(join(root, "coverage/lcov-locked.info"), 0);
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts")[0], [2, 2]);
  });

  test("combines reports that cover different lines of a file", async () => {
    await changeFiles({
      "coverage/lcov-unit.info": record("index.ts", { 1: 1, 2: 0, 6: 0 }),
      "coverage/lcov-e2e.info": record("index.ts", { 1: 0, 2: 1, 6: 1 }),
    });
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
    await eventually(
      () => extension.statusBar.text === "Coverage: 4/4 lines",
      "combined status bar text",
    );
  });

  test("combines repeated records for a file in one report", async () => {
    await changeFiles({
      "coverage/lcov.info": [13, 4, 0]
        .map((hit) => record("index.ts", { 1: hit }))
        .join(""),
    });
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
  });

  test("reports a block of uncovered lines as one problem", async () => {
    const lines = Array.from({ length: 1200 }, (_, i) => [i + 1, 0]);
    await changeFiles({
      "coverage/lcov.info": record("test.ts", Object.fromEntries(lines)),
    });
    await show();

    assert.deepStrictEqual(uncoveredBlocks("test.ts"), [[1, 1200]]);
  });

  test("reports the branches that no test takes", async () => {
    const hits = { 1: 1, 2: 1, 5: 1, 7: 1, 8: 0 };
    await changeFiles({
      "coverage/lcov.info": record("index.ts", hits, [
        "1,0,0,1", // an if that is always true: the else path isn't taken
        "1,0,1,0",
        "2,1,0,0",
        "2,1,1,4",
        "2,1,2,-",
        "5,2,0,1",
        "5,2,1,1",
        "7,3,0,0", // the next line is reported as uncovered already
        "7,3,1,1",
      ]),
    });
    await show();

    assert.deepStrictEqual(uncoveredBranches("index.ts"), [
      [1, "branch not covered"],
      [2, "2 branches not covered"],
    ]);
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[8, 8]]);
  });

  test("combines the branches of several reports", async () => {
    await changeFiles({
      "coverage/lcov.info": record("index.ts", { 1: 1, 2: 0, 5: 1 }, [
        "1,0,0,1",
        "1,0,1,0",
        "2,1,0,0", // the line didn't run, so this says nothing about its branches
        "2,1,1,0",
        "5,2,0,0",
      ]),
      "coverage/lcov-e2e.info": record("index.ts", { 1: 1, 2: 1, 5: 1 }, [
        "1,0,0,0",
        "1,0,1,1",
        "2,7,0,1",
        "5,2,0,0",
      ]),
    });
    await show();

    assert.deepStrictEqual(uncoveredBranches("index.ts"), [
      [5, "branch not covered"],
    ]);
  });

  test("applies enableBranchCoverage to the reported branches", async () => {
    await changeFiles({
      "coverage/lcov.info": record("index.ts", { 1: 1 }, ["1,0,0,0"]),
    });
    await show();
    assert.strictEqual(uncoveredBranches("index.ts").length, 1);

    await updateSetting("markiscodecoverage.enableBranchCoverage", false);

    await eventually(
      () => uncoveredBranches("index.ts").length === 0,
      "problem of the branch removed",
    );
  });

  test("clears the results when the report is deleted", async () => {
    await changeFiles({ "coverage/lcov.info": null });

    await eventually(
      () => uncoveredBlocks("index.ts").length === 0,
      "problems cleared",
    );
    assert.strictEqual(extension.coverageByFile.size, 0);
  });

  test("clears the results when the report's folder is deleted", async () => {
    await changeFiles({ "other/lcov.info": record("index.ts", { 2: 0 }) });
    await settle();
    await updateSetting("markiscodecoverage.searchCriteria", "other/*.info");
    await show();
    assert.deepStrictEqual(uncoveredBlocks("index.ts")[0], [2, 2]);

    await rm(join(root, "other"), { recursive: true });

    await eventually(
      () => uncoveredBlocks("index.ts").length === 0,
      "problems cleared",
    );
  });

  test("loads a report that arrives along with its folder", async () => {
    await changeFiles({ "new/lcov.info": record("index.ts", { 2: 0 }) });
    await updateSetting("markiscodecoverage.searchCriteria", "other/*.info");
    await settle();

    await move("new", "other");

    await eventually(
      () => uncoveredBlocks("index.ts")[0]?.[0] === 2,
      "report in the new folder",
    );
  });

  test("loads the new report when its folder is replaced", async () => {
    await changeFiles({
      "coverage/lcov.info": record("index.ts", { 1: 0 }),
      "other/lcov.info": record("index.ts", { 3: 0 }),
    });
    await show();
    await settle();

    await move("coverage", "old");
    await move("other", "coverage");

    await eventually(
      () => uncoveredBlocks("index.ts")[0]?.[0] === 3,
      "results of the new report",
    );
  });

  test("loads a report whose folder returns while a reload is running", async () => {
    await changeFiles({
      "coverage/lcov.info": record("index.ts", { 1: 0 }),
      "other/lcov.info": record("index.ts", { 3: 0 }),
    });
    await show();
    await settle();

    const search = holdNextSearch();
    await move("coverage", "old");
    await search.finished; // without a report, because its folder is gone
    await move("other", "coverage");
    await sleep(1000); // enough to notice the folder
    search.release();

    await eventually(
      () => uncoveredBlocks("index.ts")[0]?.[0] === 3,
      "results of the report that returned",
    );
  });

  test("does not reload for other files near a report", async () => {
    await settle();
    let reloads = 0;
    const listener =
      extension.fileCoverageInfoProvider.onDidChangeFileDecorations(
        () => reloads++,
      );

    await changeFiles({ "coverage/index.html": "<html></html>" });
    await settle(); // this adds a file to the workspace folder

    listener.dispose();
    assert.strictEqual(reloads, 0);
  });

  test("clears the results of files that drop out of the report", async () => {
    await changeFiles({ "coverage/lcov.info": record("test.ts", { 1: 0 }) });

    await eventually(
      () => uncoveredBlocks("test.ts").length === 1,
      "new report loaded",
    );
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
    assert.strictEqual(badge("index.ts"), undefined);
  });

  test("refreshes explorer badges when a report changes", async () => {
    await settle();
    const refreshed = nextBadgeRefresh();
    await changeFiles({ "coverage/lcov.info": record("test.ts", { 1: 0 }) });
    await refreshed;

    assert.ok(badge("test.ts"));
  });

  test("reloads when searchCriteria changes", async () => {
    await changeFilesAndWait({
      "other/lcov.info": record("index.ts", { 2: 0 }),
    });
    await updateSetting("markiscodecoverage.searchCriteria", "other/*.info");

    await eventually(
      () => uncoveredBlocks("index.ts")[0]?.[0] === 2,
      "report from the new location",
    );
  });

  test("applies exclude right away", async () => {
    await updateSetting("markiscodecoverage.exclude", { "index.ts": true });
    await eventually(
      () => !uncoveredBlocks("index.ts").length,
      "results of the excluded file removed",
    );

    await updateSetting("markiscodecoverage.exclude", { "index.ts": false });
    await eventually(
      () => uncoveredBlocks("index.ts").length > 0,
      "results of the file back",
    );
  });

  test("does not show old results for a file that was edited while it was excluded", async () => {
    await changeFiles({
      "edited.ts": "export {};\n",
      "coverage/lcov.info":
        record("edited.ts", { 1: 0 }) + record("test.ts", { 1: 0 }),
    });
    await updateSetting("markiscodecoverage.exclude", { "edited.ts": true });
    await settle();
    const editor = await openFile("edited.ts");
    await editor.edit((edit) => edit.insert(new Position(0, 0), "// new\n"));
    await editor.document.save();
    await show();

    await updateSetting("markiscodecoverage.exclude", {});
    await show();

    assert.deepStrictEqual(uncoveredBlocks("test.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("edited.ts"), []);
  });

  test("stops watching the previous searchCriteria location", async () => {
    await updateSetting("markiscodecoverage.searchCriteria", "other/*.info");
    await settle();
    let refreshed = false;
    nextBadgeRefresh().then(() => (refreshed = true));

    await changeFilesAndWait({
      "coverage/lcov.info": record("index.ts", { 1: 0 }),
    });
    await sleep(500);

    assert.strictEqual(refreshed, false);
  });

  test("finds reports in folders hidden by files.exclude", async () => {
    await updateSetting("files.exclude", { "**/coverage": true });
    await hide();
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
  });

  test("ignores reports that dependencies ship in node_modules", async () => {
    await changeFiles({
      "node_modules/dependency/lcov.info": record("dependency.ts", { 1: 0 }),
    });
    await updateSetting("markiscodecoverage.searchCriteria", "**/lcov.info");
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
    assert.deepStrictEqual(uncoveredBlocks("dependency.ts"), []);
  });

  test("loads a report in node_modules when searchCriteria asks for it", async () => {
    await changeFiles({
      "node_modules/.cache/lcov.info": record("index.ts", { 2: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "node_modules/.cache/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts")[0], [2, 2]);
  });

  test("loads reports from folders added to the workspace", async function () {
    if (!workspace.workspaceFile) return this.skip();
    await changeFiles({
      "added/file.ts": "export {};\n",
      "added/coverage/lcov.info": record("file.ts", { 1: 0 }),
    });
    await settle();

    await addWorkspaceFolder("added");
    await eventually(
      () => uncoveredBlocks("added/file.ts").length === 1,
      "report from the added folder",
    );
  });

  test("applies the exclude patterns of a workspace folder only to that folder", async function () {
    if (!workspace.workspaceFile) return this.skip();
    await changeFiles({
      "added/file.ts": "export {};\n",
      "added/index.ts": "export {};\n",
      "added/coverage/lcov.info":
        record("file.ts", { 1: 0 }) + record("index.ts", { 1: 0 }),
      "added/.vscode/settings.json": JSON.stringify({
        "markiscodecoverage.exclude": { "index.ts": true },
      }),
    });
    await settle();

    await addWorkspaceFolder("added");
    await eventually(
      () =>
        uncoveredBlocks("added/file.ts").length === 1 &&
        !uncoveredBlocks("added/index.ts").length, // VS Code may load the settings later
      "report from the added folder, without the excluded file",
    );
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
  });

  test("resolves paths from the package a report belongs to", async () => {
    await changeFiles({
      "packages/a/index.ts": "export {};\n", // the workspace folder has one too
      "packages/a/a.ts": "export {};\n",
      "packages/a/coverage/lcov.info":
        record("index.ts", { 1: 0 }) + record("a.ts", { 1: 0 }),
      "packages/b/index.ts": "export {};\n", // and so does another package
      "packages/b/a.ts": "export {};\n",
      "packages/b/src/b.ts": "export {};\n",
      "packages/b/coverage/lcov.info": record("src/b.ts", { 1: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "packages/*/coverage/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("packages/a/index.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("packages/b/src/b.ts"), [[1, 1]]);
    assert.strictEqual(extension.coverageByFile.size, 3);
  });

  test("resolves a package's report from the workspace folder if the paths start there", async () => {
    await changeFiles({
      "packages/a/index.ts": "export {};\n",
      "packages/a/coverage/lcov.info": record("packages/a/index.ts", { 1: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "packages/*/coverage/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("packages/a/index.ts"), [[1, 1]]);
  });

  test("finds the package that is named like the folder of its report", async () => {
    const apps = ["admin", "docs", "shop", "site", "web"];
    const files = apps.flatMap((app, i) => [
      [`apps/${app}/src/main.ts`, "export {};\n"],
      [
        `coverage/apps/${app}/lcov.info`,
        record("./src/main.ts", { [i + 1]: 0 }),
      ],
    ]);
    await changeFiles(Object.fromEntries(files));
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "coverage/apps/*/lcov.info",
    );
    await show();

    assert.deepStrictEqual(
      apps.map((app) => uncoveredBlocks(`apps/${app}/src/main.ts`)),
      apps.map((_, i) => [[i + 1, i + 1]]),
    );
  });

  test("finds the package that has the most files of a report", async () => {
    await changeFiles({
      "apps/shop/src/{cart.ts": "export {};\n",
      "apps/shop/src/main.ts": "export {};\n",
      "apps/shop/src/{id.ts": "export {};\n",
      "apps/web/src/main.ts": "export {};\n", // has most of the files too
      "apps/web/src/{id.ts": "export {};\n",
      "node_modules/web/src/{cart.ts": "export {};\n",
      "node_modules/web/src/main.ts": "export {};\n",
      "node_modules/web/src/{id.ts": "export {};\n",
      "coverage/web/lcov.info":
        record("src/{id.ts", { 1: 0 }) +
        record("src/main.ts", { 2: 0 }) +
        record("src/{cart.ts", { 3: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "coverage/web/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("apps/shop/src/{id.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("apps/shop/src/main.ts"), [[2, 2]]);
    assert.deepStrictEqual(uncoveredBlocks("apps/shop/src/{cart.ts"), [[3, 3]]);
  });

  test("finds the package of a report next to an older copy of it", async () => {
    // The search only looks for the first 20 files, and one of them is only left in the copy
    const files = Array.from({ length: 30 }, (_, i) => `src/file${i}.ts`);
    const older = files.slice(0, 20);
    const newer = files.slice(1);
    await changeFiles({
      ...Object.fromEntries(newer.map((file) => [`apps/web/${file}`, "\n"])),
      ...Object.fromEntries(older.map((file) => [`apps/old/${file}`, "\n"])),
      "reports/lcov.info": files.map((file) => record(file, { 1: 0 })).join(""),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "reports/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("apps/web/src/file1.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("apps/old/src/file1.ts"), []);
  });

  test("finds the package of a report if the workspace folder has one of its files", async () => {
    await changeFiles({
      "apps/web/index.ts": "export {};\n",
      "apps/web/src/cart.ts": "export {};\n",
      "apps/web/src/main.ts": "export {};\n",
      "coverage/web/lcov.info":
        record("index.ts", { 1: 0 }) +
        record("src/cart.ts", { 2: 0 }) +
        record("src/main.ts", { 3: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "coverage/web/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
    assert.deepStrictEqual(uncoveredBlocks("apps/web/index.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("apps/web/src/main.ts"), [[3, 3]]);
  });

  test("finds the package of a report that starts with files outside of it", async () => {
    const shared = Array.from({ length: 30 }, (_, i) => `shared/file${i}.ts`);
    await changeFiles({
      ...Object.fromEntries(shared.map((file) => [`apps/${file}`, ""])),
      "apps/web/src/main.ts": "export {};\n",
      "reports/outside.info":
        shared.map((file) => record(`../${file}`, {})).join("") +
        record("src/main.ts", { 1: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "reports/outside.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("apps/web/src/main.ts"), [[1, 1]]);
  });

  test("finds the package of a report with long paths or special characters", async () => {
    const numbers = Array.from({ length: 50 }, (_, i) => i);
    const folder = "a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/u/v/w/x/y/z";
    const long = numbers.map((i) => `${folder}/a-rather-long-name-${i}.ts`);
    const special = numbers.map((i) => `src/[id${i}]/{a,b}.ts`);
    await changeFiles({
      ...Object.fromEntries(long.map((file) => [`apps/long/${file}`, ""])),
      ...Object.fromEntries(special.map((file) => [`apps/web/${file}`, ""])),
      "coverage/1/lcov.info": long.map((file) => record(file, {})).join(""),
      "coverage/2/lcov.info": special.map((file) => record(file, {})).join(""),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "coverage/*/lcov.info",
    );
    await show();

    const hasResults = (file: string) =>
      extension.coverageByFile.has(uri(file).fsPath);
    assert.ok(hasResults(`apps/long/${long[0]}`));
    assert.ok(hasResults("apps/web/src/[id0]/{a,b}.ts"));
  });

  test("searches for the package of a report only once", async () => {
    await changeFiles({
      "apps/web/src/main.ts": "export {};\n",
      "coverage/web/lcov.info": record("src/main.ts", { 1: 0 }),
    });
    await settle();
    await updateSetting("markiscodecoverage.searchCriteria", "coverage/web/*");
    await show();

    const searches = recordSearches();
    await show();

    assert.deepStrictEqual(Array.from(new Set(searches)), ["*"]); // searched from coverage/web
    assert.deepStrictEqual(uncoveredBlocks("apps/web/src/main.ts"), [[1, 1]]);
  });

  test("doesn't search the workspace when agents create folders", async () => {
    // 1.14.0 searched the whole workspace for every new folder, which coding agents that
    // make worktrees, build output and caches turned into a constant load
    await show();
    await settle();
    const searches = recordSearches();

    for (let agent = 1; agent <= 4; agent++) {
      const files: Record<string, string> = {};
      for (let dir = 1; dir <= 10; dir++) {
        files[`worktree-${agent}/dist/chunk-${dir}/index.js`] = "";
        files[`worktree-${agent}/.cache/task-${dir}/out.txt`] = "";
      }
      await changeFilesAndWait(files);
    }
    await settle();

    assert.deepStrictEqual(searches, []);
    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
  });

  test("finds the package of a report again after it moved", async () => {
    await changeFiles({
      "apps/web/src/cart.ts": "export {};\n",
      "apps/web/src/main.ts": "export {};\n",
      "coverage/web/lcov.info":
        record("src/cart.ts", { 1: 0 }) + record("src/main.ts", { 2: 0 }),
    });
    await updateSetting("markiscodecoverage.searchCriteria", "coverage/web/*");
    await show();
    assert.deepStrictEqual(uncoveredBlocks("apps/web/src/main.ts"), [[2, 2]]);

    await changeFiles({
      "apps/web/src/main.ts": null, // the other file is left behind
      "packages/web/src/cart.ts": "export {};\n",
      "packages/web/src/main.ts": "export {};\n",
    });
    await show();

    assert.deepStrictEqual(uncoveredBlocks("packages/web/src/main.ts"), [
      [2, 2],
    ]);
  });

  test("does not use the results of a package that is gone", async () => {
    await changeFiles({
      "apps/web/src/main.ts": "export {};\n",
      "coverage/apps/old/lcov.info":
        record("src/[id].ts", { 1: 0 }) + record("src/main.ts", { 1: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "coverage/apps/*/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("apps/web/src/main.ts"), []);
  });

  test("finds the package of a report among many that have one of its files", async () => {
    const others = Array.from({ length: 30 }, (_, i) => `packages/a${i}`);
    await changeFiles({
      ...Object.fromEntries(others.map((dir) => [`${dir}/src/main.ts`, ""])),
      "packages/b/src/main.ts": "export {};\n",
      "packages/b/src/[id].ts": "export {};\n",
      "packages/b/src/[slug].ts": "export {};\n",
      "coverage/unit/lcov.info":
        record("src/main.ts", { 1: 0 }) +
        record("src/[id].ts", { 1: 0 }) +
        record("src/[slug].ts", { 1: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "coverage/unit/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("packages/b/src/main.ts"), [[1, 1]]);
    assert.deepStrictEqual(uncoveredBlocks("packages/a0/src/main.ts"), []);
  });

  test("does not guess which package a report belongs to", async () => {
    await changeFiles({
      "packages/a/src/main.ts": "export {};\n",
      "packages/b/src/main.ts": "export {};\n",
      "reports/lcov.info": record("src/main.ts", { 1: 0 }),
    });
    await updateSetting("markiscodecoverage.searchCriteria", "reports/*.info");
    await show();

    assert.deepStrictEqual(uncoveredBlocks("packages/a/src/main.ts"), []);
    assert.deepStrictEqual(uncoveredBlocks("packages/b/src/main.ts"), []);
  });

  test("prefers the workspace folder over a copy of the files next to the report", async () => {
    await changeFiles({
      "dist/index.ts": "export {};\n",
      "dist/coverage/lcov.info": record("index.ts", { 2: 0 }),
    });
    await updateSetting(
      "markiscodecoverage.searchCriteria",
      "dist/coverage/lcov.info",
    );
    await show();

    assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[2, 2]]);
  });

  test("matches Windows paths whatever the case of the drive letter", async function () {
    if (process.platform !== "win32") return this.skip();
    const path = uri("index.ts").fsPath;
    await changeFiles({
      "coverage/lcov.info": record(path[0].toUpperCase() + path.slice(1), {
        1: 0,
      }),
    });
    await show();

    assert.ok(extension.coverageByFile.has(path));
  });

  // VS Code has no API to ask whether a status bar item is visible
  suite("showResultsIn", () => {
    const showResultsIn = async (value: string) => {
      pretendUptime(10);
      const runs = recordTestRuns();
      await updateSetting("markiscodecoverage.showResultsIn", value);
      await eventually(() => runs.endedRuns.length > 0, "a test run");
      return runs;
    };

    test("shows the results as the coverage of a test run", async () => {
      const runs = await showResultsIn("testCoverage");

      assert.deepStrictEqual(runs.files(), {
        "index.ts": "3 of 4",
        "test.ts": "3 of 3",
      });
      assert.deepStrictEqual(await runs.lines("index.ts"), {
        1: "1",
        2: "1",
        5: "1",
        6: "0",
      });
      assert.deepStrictEqual(uncoveredBlocks("index.ts"), []);
    });

    test("shows the results in both places", async () => {
      const runs = await showResultsIn("both");

      assert.strictEqual(runs.files()["index.ts"], "3 of 4");
      assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
    });

    test("does not create test runs that take the focus or are kept", async () => {
      const [{ request, persist }] = (await showResultsIn("both")).endedRuns;

      assert.strictEqual(request.preserveFocus, true);
      assert.strictEqual(persist, false);
    });

    test("waits until VS Code has fully started", async () => {
      // It would ignore the results, or show them without the percentages in the Explorer
      await settle();
      pretendUptime(9.7);
      const runs = recordTestRuns();
      await updateSetting("markiscodecoverage.showResultsIn", "testCoverage");
      await show();
      await show();
      assert.strictEqual(runs.controllers.size, 0);

      pretendUptime(10);
      await eventually(() => runs.endedRuns.length > 0, "a test run");
      await sleep(300);
      assert.strictEqual(runs.endedRuns.length, 1);
    });

    test("shows the branches of each line", async () => {
      await changeFiles({
        "coverage/lcov.info": record("index.ts", { 1: 3, 2: 1, 5: 0 }, [
          "1,0,0,3",
          "1,0,1,0",
          "3,1,0,1", // a line without an entry of its own
          "3,1,1,1",
          "5,2,0,-",
        ]),
      });
      await show();
      const runs = await showResultsIn("testCoverage");

      assert.deepStrictEqual(runs.files(), { "index.ts": "2 of 3" });
      assert.deepStrictEqual(await runs.lines("index.ts"), {
        1: "3, 1 of 2 branches",
        2: "1",
        3: "true, 2 of 2 branches",
        5: "0",
      });

      await updateSetting("markiscodecoverage.enableBranchCoverage", false);
      await eventually(() => runs.endedRuns.length > 1, "another test run");
      assert.strictEqual((await runs.lines("index.ts"))[1], "3");
    });

    test("removes the lines of an edited file", async () => {
      const runs = await showResultsIn("testCoverage");
      const { length } = runs.endedRuns;

      await editFiles("index.ts");
      // Without another run, VS Code would keep the old lines
      await eventually(
        () => runs.endedRuns.length > length,
        "another test run",
      );

      assert.strictEqual(runs.files()["index.ts"], "3 of 4");
      assert.deepStrictEqual(await runs.lines("index.ts"), {});
      assert.notDeepStrictEqual(await runs.lines("test.ts"), {});
    });

    test("creates only one test run when many files are edited", async () => {
      // VS Code keeps the coverage of old runs in memory
      const files = ["a.ts", "b.ts", "c.ts", "d.ts"];
      await changeFiles({
        ...Object.fromEntries(files.map((file) => [file, "export {};\n"])),
        "coverage/lcov.info": files.map((f) => record(f, { 1: 1 })).join(""),
      });
      await settle();
      const runs = await showResultsIn("testCoverage");
      const { length } = runs.endedRuns;

      await editFiles("a.ts", "b.ts", "c.ts");
      await eventually(
        () => runs.endedRuns.length > length,
        "another test run",
      );
      await sleep(500);

      assert.strictEqual(runs.endedRuns.length, length + 1);
      assert.deepStrictEqual(await runs.lines("a.ts"), {});
      assert.deepStrictEqual(await runs.lines("c.ts"), {});
      assert.deepStrictEqual(await runs.lines("d.ts"), { 1: "1" });
    });

    test("does not create another test run if a reload has shown an edit", async () => {
      await settle();
      const runs = await showResultsIn("testCoverage");
      const { length } = runs.endedRuns;

      await editFiles("index.ts");
      await show();
      await sleep(500);

      assert.strictEqual(runs.endedRuns.length, length + 1);
      assert.deepStrictEqual(await runs.lines("index.ts"), {});
    });

    test("Hide removes the results and Show brings them back", async () => {
      const runs = await showResultsIn("testCoverage");

      await hide();
      assert.deepStrictEqual(runs.files(), {});
      assert.strictEqual(runs.controllers.size, 0);

      await show();
      assert.strictEqual(runs.files()["index.ts"], "3 of 4");
    });

    test("removes the results from the test coverage again", async () => {
      const runs = await showResultsIn("testCoverage");

      await updateSetting("markiscodecoverage.showResultsIn", "problems");
      await eventually(() => !runs.controllers.size, "test controller removed");

      assert.deepStrictEqual(runs.files(), {});
      assert.deepStrictEqual(uncoveredBlocks("index.ts"), [[6, 6]]);
    });

    test("leaves the coverage of other runs alone without any reports", async () => {
      const runs = await showResultsIn("testCoverage");

      await changeFiles({ "coverage/lcov.info": null });
      await show();
      assert.deepStrictEqual(runs.files(), {}); // a run without coverage removes the results

      const { length } = runs.endedRuns;
      await show();
      await hide();
      assert.strictEqual(runs.endedRuns.length, length);
      assert.strictEqual(runs.controllers.size, 0);
    });

    test("keeps the Testing view open while a tool replaces the reports", async () => {
      const runs = await showResultsIn("testCoverage");

      await changeFiles({ "coverage/lcov.info": null });
      await show();

      assert.deepStrictEqual(runs.files(), {});
      assert.strictEqual(runs.controllers.size, 1);
    });

    test("doesn't add the Testing view without any reports", async () => {
      await changeFiles({ "coverage/lcov.info": null });
      await show();
      pretendUptime(10);
      const runs = recordTestRuns();

      await updateSetting("markiscodecoverage.showResultsIn", "testCoverage");
      await show();

      assert.strictEqual(runs.controllers.size, 0);
    });

    test("loads the reports again when the test coverage is run", async () => {
      const runs = await showResultsIn("testCoverage");
      const profile = runs.endedRuns[0].request.profile!;
      const request = new TestRunRequest(undefined, undefined, profile);

      await changeFiles({ "coverage/lcov.info": record("index.ts", { 1: 0 }) });
      await profile.runHandler(request, {} as CancellationToken);

      assert.deepStrictEqual(runs.files(), { "index.ts": "0 of 1" });
      // VS Code would show nothing if the last run was for another request
      const { length } = runs.endedRuns;
      assert.strictEqual(runs.endedRuns[length - 1].request, request);

      let running = profile.runHandler(request, {} as CancellationToken);
      await hide();
      await running;

      assert.deepStrictEqual(runs.files(), {});
      assert.strictEqual(runs.controllers.size, 0);

      // This run belongs to the old controller, and Show creates a new one
      await show();
      const newProfile =
        runs.endedRuns[runs.endedRuns.length - 1].request.profile!;
      running = newProfile.runHandler(request, {} as CancellationToken);
      await hide();
      await show();
      await running;

      assert.deepStrictEqual(runs.files(), { "index.ts": "0 of 1" });
    });
  });

  function recordVisibility(statusBar: StatusBarItem): string[] {
    const calls: string[] = [];
    const { show, hide } = statusBar;
    statusBar.show = () => {
      calls.push("show");
      show.call(statusBar);
    };
    statusBar.hide = () => {
      calls.push("hide");
      hide.call(statusBar);
    };
    return calls;
  }
});
