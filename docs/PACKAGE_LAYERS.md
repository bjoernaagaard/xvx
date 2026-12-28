# Package layers

XVX is a single Bun workspace with five packages arranged in a strict three-layer DAG. `bun lint --deny-warnings` and `bun check -b` enforce the graph mechanically.

## Graph

An arrow means "imports" (value, type, re-export, or dynamic import). Every internal dependency points strictly downward; same-layer packages never import each other.

```mermaid
flowchart TB
    subgraph L2["Layer 2: application composition"]
        cli["xvx-lint (apps/xvx)"]
        docs["@xvx/docs (apps/docs, private)"]
    end
    subgraph L1["Layer 1: independent analysis engines"]
        spec["@xvx/spec"]
        render["@xvx/render"]
    end
    subgraph L0["Layer 0: portable domain core"]
        core["@xvx/core"]
    end
    cli --> spec
    cli --> render
    cli --> core
    docs --> core
    spec --> core
    render --> core
```

| Layer | Workspace | Responsibility | Allowed internal imports |
| --- | --- | --- | --- |
| 0 | `@xvx/core` | Rule catalog (`rules.json`), CSL-JSON bibliography, profile filtering, diagnostic schemas, SARIF 2.1.0 serialization, WCAG/APCA/CVD color checks (`colorjs.io`, `culori`), R-tree overlap detection (`rbush`), Schema decoder chokepoint, and `effectTest` helper. No filesystem, browser, DOM globals, network, or subprocesses. | None |
| 1 | `@xvx/spec` | Declarative Vega-Lite and raw Vega v5/v6 linting via Spectral (`ruleset.ts`, `createRulesetFunction`) and bounded offline mark/scale evaluation via native `vega-lite` + `vega` + `vega-interpreter`. No DOM globals or Playwright. | `@xvx/core` |
| 1 | `@xvx/render` | Scoped headless Chrome service (`channel: "chrome"`, offline + route-aborted) via Playwright, `@axe-core/playwright`, caller-owned `Page` or `Frame` audits (`lintRenderedPage`), uninspectable-figure notices, and rendered SVG/table/overflow checks. Only package with `"DOM"` in `tsconfig.json` `lib`. | `@xvx/core` |
| 2 | `xvx-lint` (`apps/xvx`) | Published CLI package (`xvx`, `xvx-lint`), `xvx-lint/playwright` subpath (`checkPage`, `checkFigure` for `Page` or `Frame`), multi-file batching and bounded `stdin` input, static `.ipynb` output dispatch, lazy-loaded engine dispatch, output formatting (`text`, `json`, `sarif`), exit codes, single `runMain`, and repository toolchain regression suite. | `@xvx/core`, `@xvx/spec`, `@xvx/render` |
| 2 | `@xvx/docs` (`apps/docs`, private) | Astro 7 + Starlight documentation site published to GitHub Pages, rendering the live `@xvx/core` rule catalog and bibliography plus offline Chrome self-audits in `docs.test.ts`. Excluded from `release.yml` version parity and published npm tarballs. | `@xvx/core` (tests: `@xvx/render`, `@xvx/spec`) |

## Folders and entrypoints

| Package | `src/` folders | Public entrypoints |
| --- | --- | --- |
| `@xvx/core` | `catalog`, `domain`, `schema`, `testing` | `.` (`src/index.ts`), `./testing` (`src/testing/effect-test.ts`) |
| `@xvx/spec` | `bar-channels.ts`, `compiled-marks.ts`, `dataset-lineage.ts`, `evaluation-limits.ts`, `lint-spec.ts`, `mark-encoding.ts`, `offline-view.ts`, `raw-rules.ts`, `ruleset.ts`, `spec-error.ts`, `spec-source.ts`, `spectral-functions.ts`, `vega-eval.ts` | `.` (`src/index.ts`) |
| `@xvx/render` | `audit-roots.ts`, `browser.ts`, `dom-collect.ts`, `dom-scope.ts`, `figure-checks.ts`, `inspect-dom.ts`, `lint-rendered.ts`, `page-audit.ts`, `render-checks.ts`, `render-error.ts`, `svg-underlay.ts` | `.` (`src/index.ts`) |
| `xvx-lint` | `cli` (`batch-failed-error.ts`, `input.ts`, `lint-failed-error.ts`, `main.ts`, `notebook.ts`, `output.ts`, `usage-error.ts`), `testing`, `index.ts`, `playwright.ts` | `bin: xvx, xvx-lint` (`dist/index.js`), `./playwright` (`dist/playwright.js`, `dist/playwright.d.ts`) |
| `@xvx/docs` | `components`, `content/docs`, `fixtures`, `styles`, `content.config.ts`, `focusable-tables.ts`, `docs.test.ts` | Static site (`apps/docs/dist/`, private) |

## Type checks and import bans

- `tsconfig.base.json` sets `"lib": ["ESNext"]` and strict `@effect/language-service` diagnostics; only `packages/render/tsconfig.json` adds `"DOM"` (`apps/docs` receives `DOM` types transitively through Astro's own declarations).
- `oxlint.policy.ts` enforces internal layer edges, per-package external module allowlists, Schema decoder and runtime-edge chokepoints, and syntax bans (`require`, `createRequire`, `typeof import()`, non-literal `import()`).
- [apps/xvx/src/testing/toolchain.test.ts](../apps/xvx/src/testing/toolchain.test.ts) and [apps/xvx/src/testing/package-plants.ts](../apps/xvx/src/testing/package-plants.ts) run planted negative regression fixtures against `bun lint -f json` and `effect-tsgo` to verify core package-layer edges, external allowlists, chokepoints, and key Effect diagnostics.
