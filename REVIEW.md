# Code review

## Before implementation

Every proposal for new custom code answers this question first:

> Which installed API owns this component's whole job? Cite the inspected `node_modules/` symbol, prove any remaining gap with an upstream URL/issue, and show what custom code can be deleted.

## Important

- **Zero-bespoke discipline**: Reject custom JSON walkers, color-math reimplementations, spatial collision loops, accessibility checks already owned by `axe-core`, or shell scripts in `.pre-commit-config.yaml` / `.github/`. Require direct use of Spectral, Vega, Playwright, `axe-core`, `colorjs.io`, `culori`, `rbush`, Effect Schema, and maintained Actions/hooks.
- **Offline render isolation**: `packages/render/src/lint-rendered.ts` must create Playwright browser contexts with `offline: true` and abort all intercepted routes (`context.route("**/*", ...)`). Never pass `--no-sandbox` to Chrome.
- **Copyright isolation**: No file from `/sources/`, no verbatim passages, and no long quotes from reference books may enter tracked files. Rules must be original syntheses with CSL-JSON bibliographic references only.
- **Package layers and chokepoints**: Respect `0 @xvx/core` <- `1 @xvx/spec, @xvx/render` <- `2 xvx-lint, @xvx/docs` with no same-layer imports, no weakening of `oxlint.config.ts` / `oxlint.policy.ts`, all decoding routed through `packages/core/src/schema/decode.ts`, and `DOM` lib in `tsconfig.json` confined to `@xvx/render` (private `@xvx/docs` inherits `DOM` types transitively from Astro).
- **Rule precision and abstention**: Every rule must declare clear applicability, avoid false positives on valid adversarial fixtures (e.g., line charts with non-zero axes, mixed-sign bar charts, non-numeric table cells), and emit `cantTell` when truth cannot be established from the artifact alone.

## Evidence and nits

- Ground every finding in exact `file:line` references and concrete failure impact.
- Cap `Nit` findings at 5 per review; drop style preferences without correctness impact.

## Skip

- `bun.lock`, `apps/xvx/dist/`, and `packages/*/out/`.
- Formatting, `oxlint`, `effect-tsgo`, typecheck, and unit-test failures already caught by `bun run verify`.
