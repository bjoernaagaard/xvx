# XVX agent guide

XVX runs on **Bun >= 1.5.0**, **Effect 4.2.2**, **Ultracite**, and **`@interfere/landmines`**. Read [docs/CODING_RULES.md](docs/CODING_RULES.md) before editing; its runtime, zero-bespoke, security, and lint rules are mandatory and mechanically enforced.

## Bun 1.5.0+ commands

Use Bun's built-in CLI directly. Never shadow `bun check`, `bun lint`, or `bun fmt` with `package.json` scripts of the same name, and never install `oxlint`, `oxfmt`, `prettier`, `eslint`, `vitest`, `jest`, `express`, `better-sqlite3`, `dotenv`, `ws`, or `zod`.

| Task | Command |
| --- | --- |
| Format + auto-fix lint | `bun run fix` (`bun fmt && bun lint --fix`) |
| Check format only | `bun fmt --check` |
| Lint (warnings fail) | `bun lint --deny-warnings` |
| Typecheck (Bun + Effect) | `bun run typecheck` (`bun check -b`, `bunx --bun effect-tsgo tsc -b --force`) |
| Test one runtime package + dependents | `bun run --filter "...@xvx/<package>" test` |
| Build and self-audit docs site | `bun --filter @xvx/docs verify` |
| Test a single file | `bun test <path/to/file.test.ts>` |
| Bundle CLI | `bun run build` (`bun install --frozen-lockfile && bun run verify:build`) |
| Full pre-push gate (exit 0 required) | `bun run verify` |

## Zero-bespoke policy

Never build custom parsers, rule engines, spatial indices, color-math libraries, accessibility engines, or hook shell scripts when a declared dependency or maintained tool owns the job:

- **Spec linting:** use **Spectral** (`@stoplight/spectral-core`, `@stoplight/spectral-functions`, `@stoplight/spectral-ref-resolver` offline) with a typed `RulesetDefinition` (`ruleset.ts`) and `createRulesetFunction` for static checks, and native **Vega / Vega-Lite** (`compile`, `parse`, `View` with offline `loader`) for realized mark and scale evaluation.
- **Rendered inspection:** use **Playwright** (`channel: "chrome"`, `chromiumSandbox: true`, offline with all network routes aborted, 15s timeout) + **`@axe-core/playwright`** (with native `axe.configure` for `svg-img-alt`) for WCAG/ARIA/HTML checks, **`colorjs.io`** + **`culori`** for perceptual contrast and CVD simulation, and **`rbush`** for 2D bounding-box overlap detection.
- **Catalog & output:** use standard **CSL-JSON** (`bibliography.csl.json`), W3C ACT-structured rule metadata (`rules.json`), and OASIS **SARIF 2.1.0** (`@types/sarif`).
- **Git hooks & CI:** use official **`pre-commit`** hooks (`pre-commit-hooks`, built-in `language: fail`, and direct `bun` invocations) and GitHub Actions calling `bun run verify` directly. Never add a `scripts/` directory or `.github/` helper scripts.

## Effect 4.2.2 and runtime discipline

- Services use `Context.Service<Self, Shape>()("xvx/...")` classes; errors use `Data.TaggedError` (never `extends Error`).
- Parse all external JSON and untrusted payloads through `packages/core/src/schema/decode.ts` (`decodeStrict`, `decodeLenient`, `*Result`) and `Schema.fromJsonString` (`Schema.Finite`, never `Schema.Number`, never raw `JSON.parse` in production code).
- Only runtime edges execute Effects: `runMain` in `apps/xvx/src/index.ts`, `runPromise` in `apps/xvx/src/playwright.ts` and `packages/core/src/testing/effect-test.ts`.
- Keep `effect` and `@effect/platform-bun` pinned once in the root `workspaces.catalog`.

## Mechanical enforcement

Do not add disable comments, weaken config, or add files to exemption overrides:

- **`oxlint.config.ts` + `oxlint.policy.ts` (`bun lint --deny-warnings`):** enforces `ultracite/oxlint/core`, `ultracite/oxlint/anti-slop`, `@interfere/landmines`, package layer boundaries, external module allowlists, Effect runtime edges, Schema decoder chokepoint, and Bun native APIs.
- **`tsconfig.base.json` (`bunx --bun effect-tsgo`):** enforces strict Effect 4.2.2 diagnostics as errors across all workspaces (`DOM` lib in `tsconfig.json` is restricted to `@xvx/render`; private `@xvx/docs` inherits `DOM` types transitively from Astro).
- **Toolchain regression suite:** every new lint or `effect-tsgo` ban must have a planted negative test in [toolchain.test.ts](apps/xvx/src/testing/toolchain.test.ts) or [package-plants.ts](apps/xvx/src/testing/package-plants.ts).
- **Hooks & CI:** `.pre-commit-config.yaml` guards commits (`forbid-copyrighted-sources`, `pre-commit-hooks`, `bun fmt --check`, `bun lint --deny-warnings`) and pushes (`bun run verify`); `.github/workflows/ci.yml` runs the same gate in CI.

## Packages and copyright boundary

- Layer order ([docs/PACKAGE_LAYERS.md](docs/PACKAGE_LAYERS.md)): `0 @xvx/core` <- `1 @xvx/spec, @xvx/render` <- `2 xvx-lint` (`apps/xvx`), `@xvx/docs` (`apps/docs`, private).
- Package guides: [core](packages/core/AGENTS.md), [spec](packages/spec/AGENTS.md), [render](packages/render/AGENTS.md), [cli](apps/xvx/AGENTS.md), [docs](apps/docs/AGENTS.md).
- `/sources/` holds local copyrighted reference texts and is excluded by `.gitignore`, `.ignore`, and the `forbid-copyrighted-sources` pre-commit hook. Never copy book text or long quotes into the repository; publish only synthesized original rules and bibliographic citations.
