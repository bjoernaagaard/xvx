# XVX architecture

> Browse the formatted architecture guide at **[bjoernaagaard.github.io/xvx/reference/architecture/](https://bjoernaagaard.github.io/xvx/reference/architecture/)**.

XVX lints data figures across two deterministic artifact layers without inventing a custom intermediate representation (IR) or bespoke rule DSL.

## Two-engine design

```mermaid
flowchart LR
    CLI["xvx-lint (effect/cli)"] -->|.json / .vl.json / .vg.json| Spec["@xvx/spec"]
    CLI -->|.html / .svg| Render["@xvx/render"]
    CLI -->|.ipynb| Notebook["Saved output dispatcher"]
    Notebook -->|Vega-Lite / Vega MIME| Spec
    Notebook -->|SVG / HTML MIME| Render
    Tests["xvx-lint/playwright"] -->|caller-owned Page or Frame| Render
    Spec --> Spectral["Spectral ruleset + createRulesetFunction"]
    Spec --> Vega["Vega-Lite compile + interpreted Vega View eval"]
    Render --> Playwright["Playwright Chrome (offline, routes aborted)"]
    Playwright --> Axe["@axe-core/playwright (WCAG 2.2 / ARIA / tables)"]
    Playwright --> Dom["DOM metrics -> @xvx/core (colorjs.io, rbush)"]
    Spec --> Core["@xvx/core (catalog, profiles, SARIF 2.1.0)"]
    Render --> Core
```

### Why two native engines instead of one static AST or universal IR

- **Static AST alone misses most figure defects:** real chart defects (effective axis domains after stacking/transforms, rendered label collisions, rotated text, SVG contrast against ancestor surfaces, table column alignment, horizontal overflow) only materialize once data, scales, fonts, and layout resolve.
- **No bespoke universal figure IR:** Spectral operates directly on authored Vega-Lite and raw Vega JSON (preserving exact line/column numbers), Vega evaluates compiled scales directly, and Playwright + `axe-core` inspect live rendered DOM/SVG directly.

## Off-the-shelf component ownership

| Concern | Owned by | Why |
| --- | --- | --- |
| Declarative spec rules & line locations | `@stoplight/spectral-core`, `@stoplight/spectral-functions`, `@stoplight/spectral-parsers` | Native JSONPath, `createRulesetFunction`, AST line/column ranges |
| Realized chart scale domains | `vega-lite` + `vega` | Exact runtime domains across stacking, mixed-sign data, and transforms |
| Expression evaluation | `vega-interpreter` | Runs parsed expression ASTs without `new Function` |
| Headless browser & accessibility | `playwright` (`channel: "chrome"`) + `@axe-core/playwright` + `axe-core` | Real layout/font shaping + full WCAG 2.2 / ARIA / HTML table suite |
| Color contrast & CVD | `colorjs.io` + `culori` | WCAG 2.2, advisory APCA, CIE $\Delta E_{00}$, protanopia/deuteranopia/tritanopia |
| 2D label collision | `rbush` | R-tree bounding-box overlap index |
| CLI, errors, DI, schemas | `effect` 4.2.2 + `@effect/platform-bun` | Typed services, `Data.TaggedError`, `Effect.acquireRelease`, strict Schema decoding |
| Bibliography & output | CSL-JSON + OASIS SARIF 2.1.0 (`@types/sarif`) | Interoperable citations and IDE / GitHub Code Scanning diagnostics |

## Diagnostic contract

Every diagnostic follows an agent-first structure:

- **`ruleId`, `severity`, `outcome`** (`passed` | `failed` | `inapplicable` | `cantTell`)
- **`location`** (`uri`, optional `line`/`column`, `path`, or CSS `selector`). Notebook outputs use `<notebook>#cell=<n>&output=<n>` without `line`/`column`, and SARIF keeps that suffix as a URI fragment
- **`message`** (what failed, with measured values)
- **`why`** (perceptual, statistical, or accessibility rationale)
- **`fix`** (concrete remediation in the target stack)
- **`citation`** (author-year-locator formatted from `bibliography.csl.json`)

## Notebook dispatch

`apps/xvx/src/cli/notebook.ts` decodes `nbformat` 4 JSON and selects one MIME type per saved output. It never executes cells.

| Priority | MIME type | Engine |
| --- | --- | --- |
| 1 | `application/vnd.vegalite.v*` (newest major) | `lintVegaLiteSpec` |
| 2 | `application/vnd.vega.v*` (newest major) | `lintVegaSpec` |
| 3 | `image/svg+xml` | Shared Chrome |
| 4 | `text/html` | Shared Chrome |
| 5 | Other `image/*` | None: `cantTell` `render/uninspectable-figure` |

Saved HTML is usually a fragment, so it is wrapped in a titled document before rendering. Otherwise, document-level accessibility rules would fail for every table. See [SECURITY.md](../SECURITY.md#jupyter-notebooks) for the input limits.

## CLI lazy loading and exit codes

- `apps/xvx/src/cli/main.ts` dynamically imports `@xvx/spec` or `@xvx/render` only when needed, so `xvx rules`, spec checks, and notebooks without SVG or HTML outputs never pay Playwright startup cost.
- `0` = no blocking (`error`) failures, `1` = one or more blocking lint failures (`LintFailedError`), `2` = invalid CLI invocation (`UsageError`, written to stderr), `3` = input read, decode, or engine error (`InputError`, `BatchFailedError`, `SchemaDecodeError`, `SpecLintError`, `RenderLintError`).
