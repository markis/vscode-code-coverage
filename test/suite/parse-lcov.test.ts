import * as assert from "assert";
import { parseLcov } from "../../src/parse-lcov";

suite("parseLcov", () => {
  const report = [
    "TN:unit",
    "SF:src/a.ts",
    "FN:1,add",
    "FNDA:0,add",
    "DA:1,3",
    "DA:2,0,0d9c3b",
    "LF:2",
    "LH:1",
    "end_of_record",
    "SF:C:\\src\\b.ts",
    "DA:7,1",
    "end_of_record",
  ];
  const expected = [
    {
      file: "src/a.ts",
      lines: [
        { line: 1, hit: 3 },
        { line: 2, hit: 0 },
      ],
    },
    { file: "C:\\src\\b.ts", lines: [{ line: 7, hit: 1 }] },
  ];

  test("reads the hit count of each line", () => {
    assert.deepStrictEqual(parseLcov(report.join("\n")), expected);
  });

  test("reads reports with Windows line endings", () => {
    assert.deepStrictEqual(parseLcov(report.join("\r\n")), expected);
  });

  test("skips line entries that are not valid", () => {
    const entries = [
      "DA:0,0",
      "DA:-1,0",
      "DA:x,0",
      "DA:2",
      "DA:3,-5",
      "DA:4,0",
    ];
    assert.deepStrictEqual(parseLcov(["SF:a.ts", ...entries].join("\n")), [
      { file: "a.ts", lines: [{ line: 4, hit: 0 }] },
    ]);
  });

  test("returns nothing for text that is not a report", () => {
    assert.deepStrictEqual(parseLcov(""), []);
    assert.deepStrictEqual(parseLcov("<html></html>\nDA:1,0"), []);
  });
});
