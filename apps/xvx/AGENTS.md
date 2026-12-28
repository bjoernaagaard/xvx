# `xvx-lint` (`apps/xvx`) agent guide

Layer 2 CLI package (`xvx-lint`, exposing `xvx` and `xvx-lint` binaries) at `apps/xvx`. May import `@xvx/core`, `@xvx/spec`, and `@xvx/render`.

## Ownership

- `src/index.ts`: executable entrypoint and the repository's sole production `runMain` call.
- `src/cli/main.ts`: `effect/cli` commands (`check`, `rules`) with lazy `import("@xvx/spec")` and `import("@xvx/render")` dispatch.
- `src/cli/output.ts`: `text`, `json`, and `sarif` formatters plus `usageToStderr`.
- `src/testing/toolchain.test.ts` & `src/testing/package-plants.ts`: planted negative regression suite proving `bun lint` and `effect-tsgo` enforce every rule.

## Rules

- Keep stdout strictly for diagnostic/rule output; logs and usage errors go to stderr.
- Exit `0` when no blocking (`error`) failures occur, `1` via `LintFailedError`, `2` via `UsageError`, and `3` on input/parse/engine errors.
- Whenever adding a lint or `effect-tsgo` ban in `oxlint.config.ts`, `oxlint.policy.ts`, or `tsconfig.base.json`, add a matching plant in `src/testing/toolchain.test.ts` or `src/testing/package-plants.ts`.
