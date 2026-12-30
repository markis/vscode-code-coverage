import { readdirSync } from "fs";
import { join } from "path";
import Mocha from "mocha";

export function run(): Promise<void> {
  const mocha = new Mocha({ color: true, ui: "tdd" });

  readdirSync(__dirname)
    .filter((file) => file.endsWith(".test.js"))
    .forEach((file) => mocha.addFile(join(__dirname, file)));

  return new Promise((resolve, reject) => {
    mocha.run((failures) =>
      failures ? reject(new Error(`${failures} tests failed`)) : resolve(),
    );
  });
}
