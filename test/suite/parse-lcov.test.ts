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
    "BRDA:1,0,0,2",
    "BRDA:1,0,1,-",
    "BRDA:2,0,jump to exit(a, b),0",
    "BRDA:2,e1,0,0",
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
      branches: [
        { line: 1, id: "1,0,0", hit: 2 },
        { line: 1, id: "1,0,1", hit: 0 },
        { line: 2, id: "2,0,jump to exit(a, b)", hit: 0 },
      ],
    },
    {
      file: "C:\\src\\b.ts",
      lines: [{ line: 7, hit: 1 }],
      branches: [],
    },
  ];

  test("reads the hit counts of lines and branches", () => {
    assert.deepStrictEqual(parseLcov(report.join("\n")), expected);
  });

  test("reads reports with Windows line endings", () => {
    assert.deepStrictEqual(parseLcov(report.join("\r\n")), expected);
  });

  test("skips entries that are not valid", () => {
    const entries = [
      "DA:0,0",
      "DA:-1,0",
      "DA:x,0",
      "DA:2",
      "DA:3,-5",
      "DA:4,0",
      "BRDA:0,0,0,0",
      "BRDA:1,0,0",
      "BRDA:1,0,0,x",
      "BRDA:4,0,0,0",
    ];
    assert.deepStrictEqual(parseLcov(["SF:a.ts", ...entries].join("\n")), [
      {
        file: "a.ts",
        lines: [{ line: 4, hit: 0 }],
        branches: [{ line: 4, id: "4,0,0", hit: 0 }],
      },
    ]);
  });

  test("returns nothing for text that is not a report", () => {
    assert.deepStrictEqual(parseLcov(""), []);
    assert.deepStrictEqual(parseLcov("<html></html>\nDA:1,0"), []);
  });
});
