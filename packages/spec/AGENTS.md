# `@xvx/spec` agent guide

Layer 1 declarative figure specification linter for Vega-Lite and raw Vega v5/v6. May import `@xvx/core` only (never `@xvx/render` or `xvx-lint`).

## Ownership

- `src/ruleset.ts`: native typed Spectral `RulesetDefinition`s for Vega-Lite, raw Vega, and validation against Vega's bundled schema, referencing built-in functions and `createRulesetFunction` checks directly.
- `src/raw-rules.ts`: `createRulesetFunction` checks for raw Vega palettes and opposing axes, limited to real group scopes.
- `src/spec-source.ts`: `detectSpecKind` (recognizes explicit `$schema` URLs only) and raw Vega source preparation.
- `src/mark-encoding.ts`: schemas and classification for compiled and raw mark encodings.
- `src/bar-channels.ts`: bar endpoint and scale-origin checks that decide whether a mark encodes magnitude from a baseline.
- `src/evaluation-limits.ts`: `vega-interpreter` wrapper that budgets expression work, plus the operator, format, and count limits checked before a `View` is built.
- `src/offline-view.ts`: `View` subclass that budgets parsed rows, `cross` products, and scale bins from resolved parameters while Vega runs. Create every `View` through it.
- `src/spectral-functions.ts`: native Spectral `createRulesetFunction` checks using JSON Schema `input` validation and returning exact JSON paths for line/column diagnostics.
- `src/dataset-lineage.ts`: per-dataset `bin`, `stack`, `lookup`, and external-URL lineage tracking across Vega dataset chains and scale domains.
- `src/compiled-marks.ts`: compiled Vega mark/scale/projection classification across nested groups and facets.
- `src/vega-eval.ts`: compiles Vega-Lite and evaluates Vega-Lite or raw Vega offline from expression ASTs (`vega.loader` blocking HTTP/file loads, `renderer: "none"`) with `Effect.acquireRelease` cleanup (`view.finalize()`), inspecting compiled Vega marks and realized scale domains.
- `src/lint-spec.ts`: `lintVegaLiteSpec` and `lintVegaSpec`, which run Spectral with an offline `Resolver({ resolvers: {} })` + Vega evaluation and enrich diagnostics from `@xvx/core` rule metadata.

## Rules

- Express structural checks as Spectral rules (`pattern`, `falsy`, `enumeration`, `schema`, or `createRulesetFunction`) rather than custom JSON walkers.
- Use native Vega evaluation only when a check requires realized scales or post-transform data (such as `chart/bar-zero-baseline`).
- Never evaluate expressions without `boundedInterpreter` and `{ ast: true }`; the default Vega runtime uses `new Function`.
- Report specs that exceed a limit, or Vega 5 constructs that the Vega 6 runtime cannot verify, as `cantTell` `spec/incomplete-evaluation`.
- Keep root-object multi-key rules on `given: "$"` with `createRulesetFunction` (Nimma filter predicates on `$` iterate over root property values and fail on `null` fields).
