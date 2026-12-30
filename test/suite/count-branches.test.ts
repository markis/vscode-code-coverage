import * as assert from "assert";
import { countBranches } from "../../src/count-branches";
import { parseLcov } from "../../src/parse-lcov";
import { record } from "./helpers";

suite("countBranches", () => {
  /** The number of uncovered branches by line, according to one or more reports. */
  const count = (...reports: string[]) =>
    Object.fromEntries(
      Array.from(countBranches(reports.flatMap(parseLcov)))
        .map(([line, { found, hit }]) => [line, found - hit])
        .filter(([, uncovered]) => uncovered),
    );

  test("counts the branches of each line and the ones that were taken", () => {
    const hits = { 1: 1, 2: 1, 3: 0 };
    const branches = ["1,0,0,2", "1,0,1,0", "2,1,0,1", "2,1,1,1", "3,2,0,-"];
    const reports = [
      record("a.ts", hits, branches),
      record("a.ts", hits, ["2,7,0,1"]), // from a tool that lists fewer branches
      record("a.ts", hits, ["9,8,0,1"]), // and from one that lists none on line 2
    ];
    for (const order of [reports, [...reports].reverse()]) {
      assert.deepStrictEqual(countBranches(order.flatMap(parseLcov)).get(2), {
        found: 2,
        hit: 2,
      });
    }
    assert.deepStrictEqual(Array.from(countBranches(parseLcov(reports[0]))), [
      [1, { found: 2, hit: 1 }],
      [2, { found: 2, hit: 2 }],
    ]);
  });

  test("adds up the reports of one tool", () => {
    const branches = (...taken: string[]) =>
      ["1,0,0", "1,0,1", "2,1,0", "2,1,1"].map((id, i) => `${id},${taken[i]}`);
    const unit = record("a.ts", { 1: 1, 2: 1 }, branches("1", "0", "0", "-"));
    const e2e = record("a.ts", { 1: 1, 2: 1 }, branches("0", "2", "0", "1"));

    assert.deepStrictEqual(count(unit), { 1: 1, 2: 2 });
    assert.deepStrictEqual(count(unit, e2e), { 2: 1 });
  });

  test("uses the lowest count if the branches differ between reports", () => {
    // Istanbul also lists the else that isn't there. V8 only lists the block of an if.
    const hits = { 1: 1, 3: 1 };
    const istanbul = ["1,8,0,0", "1,8,1,1", "3,9,0,0", "3,9,1,0"];
    const v8 = ["1,2,0,1", "3,5,0,0"];
    const reports = [record("a.ts", hits, istanbul), record("a.ts", hits, v8)];

    assert.deepStrictEqual(count(...reports), { 3: 1 });
    assert.deepStrictEqual(count(...reports.reverse()), { 3: 1 });
  });

  test("uses reports that have no branches for a line that ran", () => {
    const first = record("a.ts", { 1: 1, 2: 0 }, ["1,2,0,0"]);
    // V8 leaves out a block that ran as often as the code around it
    const second = record("a.ts", { 1: 1, 2: 1, 5: 1 }, ["5,2,0,1"]);
    assert.deepStrictEqual(count(first, second), {});

    const notRun = record("a.ts", { 1: 0, 2: 0, 5: 1 }, ["5,2,0,1"]);
    assert.deepStrictEqual(count(first, notRun), { 1: 1 });

    const withoutBranchCoverage = record("a.ts", { 1: 1, 2: 1 });
    assert.deepStrictEqual(count(first, withoutBranchCoverage), { 1: 1 });
  });

  test("leaves out the branches of code that didn't run", () => {
    // Line 2 is part of the statement on line 1, like a condition with several lines
    const branches = ["1,0,0,0", "1,0,1,0", "2,1,0,0", "2,1,1,0"];

    assert.deepStrictEqual(count(record("a.ts", { 4: 1, 1: 0 }, branches)), {});
    assert.deepStrictEqual(count(record("a.ts", { 4: 0, 1: 1 }, branches)), {
      1: 2,
      2: 2,
    });
  });

  test("reports the branches after a callback that didn't run", () => {
    // Line 3 is in the callback, and line 5 is part of the statement on line 1
    const branches = ["5,0,0,0", "5,0,1,1"];

    assert.deepStrictEqual(count(record("a.ts", { 1: 1, 3: 0 }, branches)), {
      5: 1,
    });
  });
});
