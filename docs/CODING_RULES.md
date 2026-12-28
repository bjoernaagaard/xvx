# XVX coding rules

These rules apply to the whole repository. Code paths below are relative to the repository root.

## Runtime and native tooling (Bun >= 1.5.0)

- Use Bun native APIs and CLI commands directly. Do not install `oxlint`, `oxfmt`, `oxlint-tsgolint`, `prettier`, `eslint`, `vitest`, `jest`, `express`, `better-sqlite3`, `dotenv`, `ws`, or `zod`.
- Use `effect` 4.2.2 for services, errors, concurrency, CLI commands, and schemas. Check APIs in `node_modules/effect/src` because v4 differs from v3 and betas. Keep `effect` and `@effect/platform-bun` pinned once in the root `workspaces.catalog`.
- Parse external JSON and config payloads through `packages/core/src/schema/decode.ts` using `Schema.fromJsonString` and `Schema.Finite` (never `Schema.Number`, never raw `JSON.parse` in production code).
- Never shadow built-in `bun check`, `bun lint`, or `bun fmt` with `package.json` scripts of the same name.
- Always run `bun run verify` and ensure exit code 0 before pushing.

## Zero-bespoke discipline

- Adopt native capabilities of declared dependencies before writing custom helpers:
  - **Spectral** owns JSONPath spec linting, custom spec functions (`createRulesetFunction`), and JSON line/column location mapping.
  - **Vega / Vega-Lite** owns scale domain compilation and dataflow evaluation.
  - **Playwright + `@axe-core/playwright`** owns headless Chrome rendering and WCAG 2.2 / ARIA / HTML table auditing.
  - **`colorjs.io` + `culori`** own WCAG 2.2 contrast, APCA contrast, CIE $\Delta E_{00}$, and color-vision-deficiency simulation.
  - **`rbush`** owns 2D bounding-box spatial indexing.
  - **`pre-commit` + GitHub Actions** own git hooks and CI without bespoke shell scripts or a `scripts/` directory.
- Document any genuine upstream gap next to the code that fills it (for example, `dequelabs/axe-core#1819` for SVG `<text>` contrast and `svg-img-alt` skipping `<svg>` elements without an explicit image role). Every `// Gap:` and `// Upstream:` comment cites, on the same line, a URL or `org/repo#123` that you opened and that supports the claim. The `require-gap-upstream-source` pre-commit hook rejects comments without one.
- Read rules as required capabilities, not as mandates for a bespoke algorithm. When an installed API provides the capability, use it and delete the custom code.
- Never write runtime code whose only purpose is to evade a lint rule. If a rule blocks the native API, prefer an equivalent library call (for example, `Record.singleton` from `effect` for a banned literal key) or a one-file override in `oxlint.config.ts` that passes its `workspace` and has a matching plant.
- Do not read or patch a `prototype`, and do not construct `TextDecoder`; use the owner's public API and `Channel.decodeText`. `packages/spec/src/offline-view.ts` holds the only `prototype` exemption, because Vega's `View` types omit the inherited `Dataflow.add` and `Dataflow.parse`.

## Packages

- Import another workspace package only by its name (`@xvx/core`, `@xvx/spec`, `@xvx/render`), and inside a package only by a relative path. List every workspace dependency as `workspace:*` in `package.json` and in `references` in `tsconfig.json`.
- Export only intentional public symbols from `src/index.ts`; never use `"./*"` wildcard exports.
- Production code never imports `@xvx/core/testing` or any `testing/` module.
- Write every import so Oxlint can verify it: `import`, `import type`, `export ... from`, or `import()` with a string literal. `require()`, `createRequire`, and `typeof import()` are banned.
- `restrictImports` in `oxlint.policy.ts` owns import bans. Because Oxlint overrides replace rule options rather than merging them, every file-level override in `oxlint.config.ts` must pass its `workspace`.

## Effect 4.2.2

- **Pure vs. effectful:** color math, geometry, SARIF serialization, rule catalog lookup, and profile filtering are pure synchronous functions. Code touching files, Vega async execution, Spectral async execution, or Playwright returns an `Effect`.
- **Errors:** one `Data.TaggedError` class per file next to its owner, with `_tag` equal to the class name (never `extends Error`).
- **Decoding:** only `packages/core/src/schema/decode.ts` calls Schema decoders (`decodeStrict`, `decodeLenient`, `*Result`).
- **Runtime edges:** `runMain` is allowed only in `apps/xvx/src/index.ts`; `runPromise` is allowed only in `apps/xvx/src/playwright.ts` and `packages/core/src/testing/effect-test.ts`. Everything else returns an `Effect`.
- **Time and concurrency:** use `Clock`, `Effect.sleep`, `Effect.timeoutOrElse`, `Effect.forEach`, and `Effect.all`. `Date.now`, `AbortSignal.timeout`, and `Promise.all`/`Promise.race` are banned in production code.
- **Network and subprocesses:** `fetch`, `Bun.fetch`, `Bun.$`, `Bun.spawn`, `node:child_process`, and `ChildProcess.make` are banned in production code.

## Ultracite and `@interfere/landmines`

- Run `bun run fix` after edits, then resolve remaining issues in code rather than suppressing lint rules.
- Never add disable comments, weaken lint config, use `any`, or add `as` type assertions (`anti-slop` rejects them).
- Use `const` arrow functions (`func-style`) and omit explicit return types on implementations (`landmines/no-explicit-return-types`); pin contracts with `satisfies`.
- Keep source files <= 500 lines, module exports <= 10 (entrypoints exempt), and avoid 3+ sibling files sharing a filename prefix (`landmines/no-prefix-cluster`).
- Colocate unit tests beside their subject (`*.test.ts`) and use `effectTest` from `@xvx/core/testing` for Effect tests. Never use test doubles, fixed sleeps, flake retries, or cold-start process launches inside test bodies (start shared processes in `beforeAll`).
- Prose comments are disallowed (`landmines/no-comments`); only TSDoc on public exports and `// WARNING:`, `// SAFETY:`, `// Gap:`, `// Upstream:` markers are permitted.
