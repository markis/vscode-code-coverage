# AGENTS.md - Developer Guide for AI Coding Assistants

This guide is for AI coding assistants working on Code Coverage.

## Project Overview

A VS Code extension that highlights lines not covered by tests, reading lcov
files.

## Layout

- `src/` - extension source; `test/` - tests run in VS Code.
- `example/` - sample workspace; `images/` - Marketplace assets.

## Build, Test, and Lint Commands

```bash
mise install          # tools pinned in .config/mise.toml
hk check --all        # every check CI runs
hk fix --all          # apply automatic fixes where a step supports them
```

The checks in `.config/hk.pkl` are: `prettier`, `eslint`, `tsc`, `test`. The
pre-commit hook runs the linters without changing files.

## Notes

Run `npm ci` first. Tests need a display (CI provides one). `publish.yml`
releases to the Marketplace and Open VSX.

## Git Workflow

- Main branch: `main`, protected by a ruleset; changes land through
  squash-merged pull requests.
- Commit messages and pull request titles follow Conventional Commits (`feat:`,
  `fix:`, `chore:`, `ci:`, `docs:`).
- CI (`.github/workflows/check.yml`) runs the same hk steps through the shared
  markis/.github hk-check workflow; the status check is `check / hk`.
- Renovate (`.github/renovate.json5`, shared presets from
  markis/renovate-config) opens dependency and tool-version updates.
