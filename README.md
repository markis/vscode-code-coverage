# Code Coverage

Code Coverage is a powerful Visual Studio Code extension that helps you analyze and improve the test coverage of your codebase. It highlights lines of code that are not covered by tests, providing valuable insights into areas that require additional testing. With Code Coverage, you can easily identify and track the coverage status of your project, improving its overall quality and reliability.

![Demo](images/demo.png)

## Features

* **Comprehensive Coverage Analysis:** Code Coverage identifies and highlights lines of code that are not covered by tests, allowing you to focus on improving the areas with low coverage.

* **Efficient Resource Usage:** With a small memory and processor footprint, Code Coverage seamlessly integrates into your development workflow without impacting your productivity.

* **Support for Multiple lcov File Formats:** Code Coverage supports multiple lcov file formats, enabling you to use your language's code coverage tools and seamlessly integrate them with the extension.

## Compared With Coverage Gutters

[Coverage Gutters](https://marketplace.visualstudio.com/items?itemName=ryanluker.vscode-coverage-gutters) also shows coverage reports in Visual Studio Code. It marks the lines of the files that you have open, while Code Coverage finds the uncovered lines of your whole project. You can also use both at the same time.

| | Code Coverage | Coverage Gutters |
| --- | --- | --- |
| Uncovered lines | Listed in the Problems panel for all files, and underlined in the editor | Marked in the files that are open |
| Covered lines | Marked if you show the results as [test coverage](#test-coverage) | Marked in the files that are open |
| Files with low coverage | Badges in the Explorer, or percentages with [test coverage](#test-coverage) | Only the percentage of the active file, in the status bar |
| When it starts | With Visual Studio Code | When you select "Watch", or with Visual Studio Code if you change a setting |
| Files you have edited | Hides the results until you run the tests again | Keeps the marks, even if the line numbers have changed |
| Report formats | lcov | lcov, Clover, Cobertura and JaCoCo |
| Reports from another computer or a container | Only if they have relative paths | Yes, but absolute paths may need a setting |

## Getting Started

To start using Code Coverage, follow these simple steps:

1. Generate lcov reports (`.info` files) using your preferred code coverage tools for your programming language.

2. In Visual Studio Code, navigate to the extension settings by clicking on the gear icon in the sidebar and selecting "Settings" (or by using the shortcut `Ctrl+,` on Windows or `Cmd+,` on Mac).

3. Locate the "Search Criteria" setting (`markiscodecoverage.searchCriteria`) and set it to the path where your coverage files are located. The default value is `coverage/lcov*.info`, but you can customize it to match your project's setup.

4. Optionally, you can modify the default behavior of Code Coverage by changing the "Enable on Startup" setting (`markiscodecoverage.enableOnStartup`). By default, Code Coverage is enabled when Visual Studio Code starts, but you can disable this behavior if desired.

5. Open your project in Visual Studio Code and navigate to the file you want to analyze. Code Coverage will automatically highlight the uncovered lines under the Problems window, providing you with a clear overview of your project's coverage status.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `markiscodecoverage.searchCriteria` | `coverage/lcov*.info` | Glob pattern for the lcov reports, relative to each workspace folder. |
| `markiscodecoverage.exclude` | `{}` | Files and folders to leave out, as glob patterns relative to each workspace folder, like `{ "legacy": true, "**/*.gen.ts": true }`. |
| `markiscodecoverage.showResultsIn` | `problems` | Where to show the results: in the Problems panel (`problems`), as [test coverage](#test-coverage) (`testCoverage`), or in `both`. |
| `markiscodecoverage.coverageThreshold` | `80` | Files with a lower percentage of covered lines get a badge in the Explorer. Set this to `0` to turn the badges off. |
| `markiscodecoverage.enableOnStartup` | `true` | Show the coverage when Visual Studio Code starts. When this is off, use the `code-coverage.show` command to see it. |
| `markiscodecoverage.enableDecorations` | `false` | Also highlight the uncovered lines in the editor. |
| `markiscodecoverage.enableBranchCoverage` | `true` | Also report the branches that no test takes, such as the missing `else` of an `if`. This needs a report with branch coverage. |

### Test Coverage

Visual Studio Code has its own way to show the coverage of a test run. Set `markiscodecoverage.showResultsIn` to `testCoverage` to see your reports like that:

![Percentages in the Explorer, and marks next to the line numbers](images/test-coverage.png)

The Explorer shows the percentage of covered lines for each file and folder. In the editor, covered lines are green and uncovered ones are red. The striped ones have branches that no test takes. The coverage button at the top right shows how often each line ran. When Visual Studio Code starts, it takes about 10 seconds until the coverage appears.

This works best if you run your tests in a terminal, because Visual Studio Code treats every report as a test run and mostly shows the last one:

* If you run tests in the Testing view, their results replace your reports. Use the `code-coverage.show` command to see the reports again.

* If a report is loaded after that, the failure messages of your tests disappear from the editor, and the Testing view shows the summary of the report, which has no tests. "Rerun Last Run" doesn't run your tests again either.

* Visual Studio Code keeps the coverage of old runs in memory. This can matter for big projects: with 3,000 files, each new report takes about 2.5 MB. "Test: Clear All Results" frees it.

### Multiple Reports and Monorepos

When several reports match, Code Coverage combines them: a line or branch is covered if any of the reports covers it.

For a monorepo with a report in each package, use a pattern like `packages/*/coverage/lcov.info`. The paths in a report can be relative to the workspace folder or to the package. Reports can also be stored outside of the packages, like `coverage/apps/web/lcov.info` for `apps/web`. Reports inside `node_modules` are only used if the pattern contains `node_modules`.

### Colors

You can change the colors in your `settings.json`:

```json
"workbench.colorCustomizations": {
  "markiscodecoverage.colorUncoveredLineText": "#FF7F2750",
  "markiscodecoverage.colorUncoveredLineRuler": "#FF7F27BF",
  "markiscodecoverage.insufficientCoverageForeground": "#C74E39"
}
```

These are the background of uncovered lines, their marks in the scroll bar, and the badges in the Explorer.

## Troubleshooting

* **The results of a file disappear when you edit it.** The line numbers in the report no longer match the file. The results come back when you save the file and run your tests again.

* **Results are missing.** Select "Code Coverage" in the Output panel. It lists the reports that were loaded, and why results are left out. If most files from a report don't exist, their paths may come from another computer or a container, like `/app/src/index.ts`.

## Commands

Code Coverage provides the following commands that you can use to control the display of coverage information. You can also map these commands to custom key bindings in Visual Studio Code to further streamline your workflow.

* `code-coverage.hide`: Hides the code coverage overlay, allowing you to focus on your code without the distraction of coverage highlighting.

* `code-coverage.show`: Shows the code coverage overlay, highlighting the lines of code that are not covered by tests.

To map these commands to key bindings, refer to the [official Visual Studio Code documentation](https://code.visualstudio.com/docs/getstarted/keybindings).

## Feedback and Contributions

We welcome your feedback and contributions to make Code Coverage even better. If you encounter any issues, have suggestions for improvements, or would like to contribute to the project, please visit our [GitHub repository](https://github.com/markis/vscode-code-coverage) and open an issue or pull request.

## License

Code Coverage is released under the [MIT License](LICENSE).

## About the Author

This extension is developed and maintained by [Markis Taylor](https://markis.codes). Feel free to reach out to me with any questions or feedback you may have.
