# `xvx-lint` (`apps/xvx`) agent guide

Layer 2 CLI package (`xvx-lint`, exposing `xvx` and `xvx-lint` binaries) at `apps/xvx`. May import `@xvx/core`, `@xvx/spec`, and `@xvx/render`.

## Ownership

- `src/index.ts`: executable entrypoint and the repository's sole production `runMain` call.
- `src/playwright.ts`: `./playwright` Node-compatible ESM + `.d.ts` subpath exporting `checkPage` and `checkFigure` for caller-owned Playwright pages.
- `src/cli/main.ts`: `effect/cli` commands (`check`, `rules`) with multi-file batching, lazy shared Chrome via `import("@xvx/render")`, and lazy `import("@xvx/spec")` dispatch.
- `src/cli/input.ts`: extension validation (`.vl.json`, `.json`, `.html`, `.htm`, `.svg`), `stdin` flag validation, and bounded strict UTF-8 `stdin` reader (16 MiB cap).
- `src/cli/output.ts`: `text`, `json`, and `sarif` formatters plus `usageToStderr`.
- `src/cli/batch-failed-error.ts`, `src/cli/lint-failed-error.ts`, `src/cli/usage-error.ts`: CLI exit-code tagged errors (`3`, `1`, `2`).
- `src/testing/toolchain.test.ts` & `src/testing/package-plants.ts`: planted negative regression suite proving `bun lint` and `effect-tsgo` enforce every rule.

## Rules

- Keep stdout strictly for diagnostic/rule output; logs and usage errors go to stderr.
- Exit `0` when no blocking (`error`) failures occur, `1` via `LintFailedError`, `2` via `UsageError`, and `3` via `BatchFailedError` or input/parse/engine errors (batch precedence `3 > 1 > 0`).
- Whenever adding a lint or `effect-tsgo` ban in `oxlint.config.ts`, `oxlint.policy.ts`, or `tsconfig.base.json`, add a matching plant in `src/testing/toolchain.test.ts` or `src/testing/package-plants.ts`.
