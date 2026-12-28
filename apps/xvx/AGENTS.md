# `xvx-lint` (`apps/xvx`) agent guide

Layer 2 CLI package (`xvx-lint`, exposing `xvx` and `xvx-lint` binaries) at `apps/xvx`. May import `@xvx/core`, `@xvx/spec`, and `@xvx/render`.

## Ownership

- `src/index.ts`: executable entrypoint and the repository's sole production `runMain` call.
- `src/playwright.ts`: `./playwright` Node-compatible ESM + `.d.ts` subpath exporting `checkPage` and `checkFigure` for a caller-owned Playwright `Page` or `Frame`.
- `src/cli/main.ts`: `effect/cli` commands (`check`, `rules`) with multi-file batching, lazy shared Chrome via `import("@xvx/render")`, and lazy `import("@xvx/spec")` dispatch to Vega-Lite or raw Vega.
- `src/cli/input.ts`: extension validation (`.vl.json`, `.vg.json`, `.json`, `.ipynb`, `.html`, `.htm`, `.svg`), `stdin` flag validation, and bounded strict UTF-8 reader for `stdin` and notebooks (16 MiB cap).
- `src/cli/notebook.ts`: static `nbformat` 4 decoder, MIME priority, cell/output/payload limits, and the raster-only `cantTell` notice.
- `src/cli/output.ts`: `text`, `json`, and `sarif` formatters, failure messages that print only known categories of spec engine errors, and `usageToStderr`.
- `src/cli/batch-failed-error.ts`, `src/cli/lint-failed-error.ts`, `src/cli/usage-error.ts`: CLI exit-code tagged errors (`3`, `1`, `2`).
- `src/testing/toolchain.test.ts` & `src/testing/package-plants.ts`: planted negative regression suite proving `bun lint` and `effect-tsgo` enforce every rule.

## Rules

- Keep stdout strictly for diagnostic/rule output; logs and usage errors go to stderr.
- Exit `0` when no blocking (`error`) failures occur, `1` via `LintFailedError`, `2` via `UsageError`, and `3` via `BatchFailedError` or input/parse/engine errors (batch precedence `3 > 1 > 0`).
- Never print a raw `SpecLintError` cause; Vega-Lite embeds rejected input in its messages.
- Never execute notebook cells, and never start Chrome for a notebook without SVG or HTML outputs.
- Whenever adding a lint or `effect-tsgo` ban in `oxlint.config.ts`, `oxlint.policy.ts`, or `tsconfig.base.json`, add a matching plant in `src/testing/toolchain.test.ts` or `src/testing/package-plants.ts`.
