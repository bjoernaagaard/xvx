# `@xvx/spec` agent guide

Layer 1 declarative figure specification linter. May import `@xvx/core` only (never `@xvx/render` or `@xvx/cli`).

## Ownership

- `src/ruleset.ts`: native typed Spectral `RulesetDefinition` referencing built-in functions (`pattern`) and `createRulesetFunction` checks directly.
- `src/spectral-functions.ts`: native Spectral `createRulesetFunction` checks using JSON Schema `input` validation and returning exact JSON paths for line/column diagnostics.
- `src/dataset-lineage.ts`: per-dataset `bin`, `stack`, `lookup`, and external-URL lineage tracking across Vega dataset chains and scale domains.
- `src/compiled-marks.ts`: compiled Vega mark/scale/projection classification across nested groups and facets.
- `src/vega-eval.ts`: compiles and evaluates Vega-Lite specs offline (`vega.loader` blocking HTTP/file loads, `renderer: "none"`) with `Effect.acquireRelease` cleanup (`view.finalize()`), inspecting compiled Vega marks and realized scale domains.
- `src/lint-spec.ts`: runs Spectral with an offline `Resolver({ resolvers: {} })` + Vega evaluation and enriches diagnostics from `@xvx/core` rule metadata.

## Rules

- Express structural checks as Spectral rules (`pattern`, `falsy`, `enumeration`, `schema`, or `createRulesetFunction`) rather than custom JSON walkers.
- Use native Vega evaluation only when a check requires realized scales or post-transform data (such as `chart/bar-zero-baseline`).
- Keep root-object multi-key rules on `given: "$"` with `createRulesetFunction` (Nimma filter predicates on `$` iterate over root property values and fail on `null` fields).
