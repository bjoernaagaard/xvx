# Changelog

All notable changes to XVX are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-28

### Added

- **Core catalog & domain engine (`@xvx/core`):**
  - 17 W3C ACT-structured figure rules across charts, color perception, small multiples, time-series, maps, layout, tables, dashboards, accessibility, and offline rendering (`default`, `analytical`, `publication`, `accessibility`, and `strict` profiles).
  - 21 CSL-JSON bibliography entries grounding every rule in data-visualization, cartography, typography, and WCAG 2.2 / Chartability literature.
  - Perceptual WCAG 2.2 / APCA contrast, alpha compositing, CIEDE2000 CVD palette checks (`colorjs.io`, `culori`), 2D label overlap detection (`rbush`), OASIS SARIF 2.1.0 output (`@types/sarif`), and Effect Schema decoding with value redaction.
- **Declarative spec engine (`@xvx/spec`):**
  - Typed Spectral `RulesetDefinition` with offline `Resolver({ resolvers: {} })` and exact JSON path/line reporting.
  - Offline Vega / Vega-Lite compilation and evaluation (`vega.loader` blocking HTTP and local file loads) with per-dataset `bin`, `stack`, `facet`, and `lookup` lineage tracking.
- **Rendered HTML/SVG engine (`@xvx/render`):**
  - Sandboxed (`chromiumSandbox: true`), offline, route-aborted, 15s time-bounded Playwright Chrome inspection with native `axe-core` WCAG 2.2 checks (`svg-img-alt` configured natively) and `axe.utils.getSelector`.
  - `SVGGeometryElement.isPointInFill`, clip-path, opacity-composited SVG contrast, rotated-label SAT overlap filtering, rotated tick vs. y-axis title separation, numeric table alignment / `tabular-nums`, and horizontal overflow checks.
- **CLI & toolchain (`@xvx/cli`):**
  - `xvx check` (`text`, `json`, `sarif`; exit codes `0`–`3`) and `xvx rules` commands.
  - Strict Bun 1.5.0 + Effect 4.2.2 + Ultracite + `@interfere/landmines` + `effect-tsgo` mechanical enforcement with planted negative regression tests, SHA-pinned `pre-commit` hooks, GitHub Actions CI, and tag-triggered release workflow.
  - MIT License (`LICENSE`).
