# Rule design and corpus synthesis

> Browse the live 19-rule catalog and 21-source bibliography at **[bjoernaagaard.github.io/xvx/reference/rules/](https://bjoernaagaard.github.io/xvx/reference/rules/)**.

XVX synthesizes original, mechanizable visualization rules informed by 19 foundational works on charts, tables, time-series, dashboards, maps, networks, explanatory multiples, perception, and typography, plus W3C WCAG 2.2 and Chartability.

## Copyright and provenance boundary

- Local reference texts under `/sources/` are strictly gitignored, excluded from search (`.ignore`), and blocked from commits by the `forbid-copyrighted-sources` pre-commit hook.
- Tracked files contain **zero verbatim excerpts or long quotes** from copyrighted texts.
- Every rule in [packages/core/src/catalog/rules.json](../packages/core/src/catalog/rules.json) is written in original prose and cites only standard bibliographic identifiers from [packages/core/src/catalog/bibliography.csl.json](../packages/core/src/catalog/bibliography.csl.json) with chapter/section locators.

## W3C ACT-structured rule metadata

Each rule entry in `rules.json` follows the structure of the W3C Accessibility Conformance Testing (ACT) Rules Format 1.1:

- **`id`**, **`domain`**, **`layer`** (`spec` | `render`), **`strength`** (`hard` | `default` | `contested` | `advisory`)
- **`applicability`**: exact artifact scope where the rule fires (narrowed first to avoid false positives)
- **`expectation`**: testable invariant expected of applicable figures
- **`remediation`**: concrete actionable fix for humans and coding agents
- **`sources`**: CSL-JSON IDs with `locator` and `stance` (`supports` | `limits` | `conflicts`)
- **`profiles`**: named profiles enabling the rule (`default`, `analytical`, `publication`, `accessibility`, `strict`)

### Four-state outcomes

Every check reports one of four ACT outcomes:

- `passed` / `inapplicable` (omitted from SARIF result lists)
- `failed` (confirmed violation)
- `cantTell` (non-blocking abstention when truth cannot be established from the artifact alone, such as `map/choropleth-normalized` when data semantics are absent from a Vega-Lite spec)

## Resolving author disagreements without invented weights

1. **Narrow applicability first:** length-encoded magnitude bars require zero baselines (`chart/bar-zero-baseline`), while line charts, range bars (`x2`/`y2`), log scales, and mixed-sign bar charts are excluded. This reconciles zero-baseline rules with Cleveland's warning against forcing zero on position scales.
2. **Use profiles for genuine editorial trade-offs:** contested rules such as `multiples/consistent-facet-scales` stay off in `default` and turn on in `analytical`, `publication`, and `strict`.
3. **Avoid arbitrary numeric scores:** XVX reports discrete severities (`error`, `warning`, `note`) and profiles rather than uncalibrated heuristic point weights.

## Built-in rule coverage across domains

| Domain | Built-in rules | Engine |
| --- | --- | --- |
| Charts | `chart/bar-zero-baseline`, `chart/no-dual-y-axis`, `chart/no-pie-high-cardinality` | Vega + Spectral |
| Color & perception | `color/no-rainbow-palette`, `color/palette-cvd-distinguishable`, `perception/svg-text-contrast` | Spectral + `colorjs.io`/`culori` |
| Small multiples | `multiples/consistent-facet-scales` | Spectral |
| Time-series | `timeseries/temporal-axis-orientation` | Compiled Vega |
| Maps | `map/no-mercator-choropleth`, `map/choropleth-normalized` (`cantTell`) | Compiled Vega |
| Layout | `layout/label-overlap`, `layout/no-steep-rotated-labels`, `render/offline-resource-blocked` (`cantTell`) | Playwright + `rbush` |
| Tables & typography | `table/numeric-right-align`, `table/tabular-nums` (+ `axe-core` table semantics) | Playwright + `axe-core` |
| Dashboards | `dashboard/no-horizontal-overflow` | Playwright |
| Accessibility | `a11y/svg-img-alt` (expanded via `axe.configure`) + full `@axe-core/playwright` WCAG 2.2 suite | Playwright + `axe-core` |

Networks/trees (node-link label overlap is already caught by `layout/label-overlap`; graph-density metrics are planned) and subjective editorial checks (takeaway titles, prose-table numeric agreement) remain out of blocking CI and belong in optional advisory evaluation suites.
