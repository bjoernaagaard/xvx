# Changelog

All notable changes to XVX are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.3] - 2026-12-30

### Fixed

- **Core CVD math & CLI SARIF reporting (`@xvx/core`, `xvx-lint`, `#11`, `#14`, `#15`):**
  - Applied `culori`'s Machado (2009) color-vision-deficiency filters in linear-light RGB (`lrgb`) instead of gamma-encoded sRGB before computing CIEDE2000 distances.
  - Added `encoding.stroke` to Vega-Lite CVD palette checks, guarded view-level Spectral rules against inert payloads (`data.values`, `datasets`, `usermeta`), and updated `multiples/consistent-facet-scales` remediation to valid Vega-Lite JSON (`"resolve": {"scale": {"x": "shared", "y": "shared"}}`).
  - Emitted a schema-valid failed SARIF 2.1.0 invocation (`executionSuccessful: false` with `toolExecutionNotifications`) when a lone input exits `3`, and carried notebook cell fragments in a dedicated `location.fragment` field so literal filenames containing `#cell=...` are percent-encoded properly.
- **Spec mark accuracy & verified source paths (`@xvx/spec`, `#12`, `#13`, `#15`):**
  - Checked histogram count axes independently from binned axes, required `anchor.value === 0` so constant datum intervals are not misclassified as magnitude bars, verified domain-driven raw Vega bar anchors against realized scale ranges, and updated local-scale remediation wording when data is inline.
  - Required realized areal GeoJSON geometry (`Polygon`/`MultiPolygon`) for choropleth rules, required two or more layers with enabled y-axes for Vega-Lite dual-axis warnings, resolved inherited ancestor scales in nested raw Vega groups, and counted only visible non-zero-angle arc slices with angular data encoding.
  - Verified evaluated spec diagnostic paths via Spectral's `Document.getRangeForJsonPath`, falling back to file-level `{ uri }` rather than emitting nonexistent root paths.
- **Rendered SVG, table, and frame safety (`@xvx/render`, `#5`–`#10`):**
  - Added 5-point SVG surface sampling, `isPointInStroke` support (ignoring zero-width strokes), overflow/clip/occlusion exclusion for invisible SVG text, and honest `cantTell` abstention whenever overlapping sibling/nested SVGs (such as layered Plotly figures), partial stripes, gradients/images/`<use>`, mixed `<tspan>` runs, or uncertain clip-paths prevent reliable contrast measurement.
  - Applied `getScreenCTM()` screen scaling for the WCAG large-text threshold, opacity-aware remediation wording for translucent text, and extra decimal precision at contrast boundaries.
  - Applied 4-corner SAT overlap filtering from `0.5°` (omitting inflated AABB `px²` on rotated overlaps), measured leaf `<tspan>` boxes for multi-line labels, and emitted `cantTell` on horizontally aligned rows of vertical labels instead of library-specific tick heuristics.
  - Measured visible `Range.getClientRects()` clipped by `overflow: hidden/clip` for HTML table headers, excluded hidden/transparent descendants from numeric cells, resolved controlling block `text-align`/`direction` (RTL-aware) and `tabular-nums`, and emitted `cantTell` on flex/grid/floated/positioned/mixed-alignment cells.
  - Detached and restored writable `window.axe` on child frames during `Page` audits and enabled native `axe-core` `frame-tested` so locked child frames report `a11y/frame-tested` `cantTell`.

## [0.3.2] - 2026-12-28

### Added

- **Documentation site (`@xvx/docs`, GitHub Pages):**
  - Added private Layer 2 workspace `apps/docs` built on Astro 7 (`7.5.3`) and Starlight (`0.43.4`), publishing guides, visual before/after rule comparisons, live catalog-generated rule and bibliography pages (`@xvx/core`), Pagefind search, and agent-ready `/llms.txt` and `/llms-full.txt` at `https://bjoernaagaard.github.io/xvx/`.
  - Added `.github/workflows/docs.yml` with pinned action SHAs, build-time link validation (`starlight-links-validator`), CLI output parity checks, and offline headless Chrome self-audits (`@xvx/render` + `@xvx/spec`) in light/dark themes at 1280px and 390px viewports.
  - Added root `CONTRIBUTING.md`, updated `README.md`, `apps/xvx/README.md`, `package.json` `homepage`, and `apps/xvx/package.json` description/keywords.

## [0.3.1] - 2026-12-28

### Fixed

- **Raw Vega schema correctness & faceted pie counting (`@xvx/spec`):**
  - Removed the `normalizeNamedSchemes` mutator so invalid raw Vega `{ range: { scheme: { name } } }` objects are rejected by `vega/vega-schema.json` (for scales) and a `vega-config-scheme` Spectral rule (for `config.range`) instead of rewritten into a false pass.
  - Switched realized pie/donut slice counting to `view.scenegraph()` and `vega.sceneVisit`, counting realized `arc` items per panel (aggregated once per arc mark, handling sparse 2D facets, blocked parent groups, and shadowed local dataset lineage cleanly) instead of abstaining with `cantTell`.
- **Import policy escaping (`oxlint.policy.ts`):**
  - Escaped package names with `RegExp.escape()` when building external allowlist patterns so lookalike packages (such as `colorjsXio` for `colorjs.io`) are rejected mechanically, and replaced stale `@xvx/cli` references with `xvx-lint`.

### Changed

- **Adopt-native Tier 1 cleanup (`@xvx/spec`, `@xvx/render`, `xvx-lint`):**
  - Replaced manual chunked UTF-8 byte limiting in `apps/xvx/src/cli/input.ts` with Effect 4.2.2 `Stream.limitBytes` and `Channel.decodeText("utf-8", { fatal: true })`.
  - Replaced `defineSpectralRule` (`Map` + `Object.fromEntries`) with `Record.singleton("then", assertion)` and cached compiled Spectral `Ruleset` instances at module load with a fresh offline `Resolver` per document.
  - Adopted native `vega.logger(VegaError, "error", handler)`, `vega.array()`, `vega.extent()`, and `DOMPoint.matrixTransform(ctm)`.
  - Single-sourced spec compiler error redaction in `@xvx/spec` (`SpecLintError`) and removed the duplicate CLI allowlist in `apps/xvx/src/cli/output.ts`.
- **Mechanical anti-bespoke gates (`.pre-commit-config.yaml`, `oxlint.config.ts`, `REVIEW.md`, `docs/CODING_RULES.md`):**
  - Added a `pre-commit` `pygrep` hook requiring every `// Gap:` and `// Upstream:` comment to cite an upstream URL or `org/repo#123` reference, and updated all existing comments with verified sources.
  - Added Oxlint `no-restricted-syntax` bans (with planted negative tests) for `.prototype` access (outside `offline-view.ts`) and manual `new TextDecoder(...)` in production code.

## [0.3.0] - 2026-12-28

### Added

- **Static Jupyter notebooks (`xvx-lint`):**
  - `xvx check report.ipynb` and `--input-format ipynb` check the saved outputs of `nbformat` 4 notebooks without executing cells. Each output is checked as its first available type: Vega-Lite, Vega, SVG, then HTML. Raster-only outputs get a `cantTell` `render/uninspectable-figure` notice without starting Chrome.
  - Diagnostics point to `<notebook>#cell=<n>&output=<n>` (0-based). One failing or malformed output exits `3` without discarding results from the others.
  - Notebooks are limited to 16 MiB, 10,000 cells, 200 figure outputs, and 8 MiB per output.
- **Raw Vega v5 and v6 (`@xvx/spec`, `xvx-lint`):**
  - `xvx check` accepts `.vg.json`, `.json` with a Vega v5 or v6 `$schema`, and `--input-format vg.json`. Other `.json` files are still checked as Vega-Lite.
  - Specs are validated against the bundled Vega 6 schema, then checked for bar baselines, pie cardinality, palettes, dual axes, and map projections.
- **Frame-scoped audits (`@xvx/render`, `xvx-lint/playwright`):**
  - `checkPage`, `checkFigure`, and `lintRenderedPage` accept a Playwright `Page` or `Frame`, including cross-origin and strict-CSP frames. Visible nested frames exposed to `axe-core` are reported as `cantTell` `a11y/frame-tested` notices.
- **Recipes (`docs/RECIPES.md`):** Vitest Browser Mode, `@storybook/addon-vitest`, raw Vega, and Jupyter notebooks.

### Changed

- SARIF output keeps a `#cell=<n>&output=<n>` suffix as a URI fragment and still percent-encodes the file path before it (`@xvx/core`).

### Security

- Vega and Vega-Lite expressions are now interpreted from their AST with `vega-interpreter` instead of compiled with `new Function`. Specs that exceed the evaluation limits get a `cantTell` `spec/incomplete-evaluation` notice.
- Errors on stderr and in SARIF `invocations` no longer repeat rejected Vega-Lite content.

## [0.2.0] - 2026-12-28

### Added

- **Honest coverage & file validation (`@xvx/core`, `@xvx/render`, `xvx-lint`):**
  - Added advisory `render/uninspectable-figure` (`cantTell`) rule across all five profiles for visible non-decorative `<canvas>` figures, `<img src="data:image/svg+xml...">`, and path-outlined zero-`<text>` SVGs (including Matplotlib default `<defs><path>` + `<use>` glyph outlines).
  - Strict CLI input validation rejecting unknown file extensions (`.png`, `.pdf`, `.txt`, etc.) and empty or non-SVG `.svg` / `--input-format svg` inputs with exit `3` before launching Chrome (retaining `.json` as Vega-Lite).
- **Multi-file CLI batching & bounded `stdin` (`xvx-lint`):**
  - `xvx check <files...>` batches multiple specs, HTML files, and SVGs into a single `text`, flat `Diagnostic[]` `json`, or OASIS SARIF 2.1.0 output (recording failed batch inputs in SARIF `invocations`), sharing one lazily acquired `ChromeBrowser.layer` across rendered files with zero Chrome startup for spec-only batches and exit precedence `3 > 1 > 0` (`2` for invalid flags/usage).
  - `xvx check - --input-format <svg|html|vl.json> [--stdin-filename <name>]` reads bounded UTF-8 standard input via Effect `Stdio`/`Stream` with a 16 MiB cap (aborting immediately on overflow or invalid UTF-8 with exit `3`).
- **Page-scoped rendered audits & `xvx-lint/playwright` (`@xvx/render`, `xvx-lint`):**
  - Extracted reusable `lintRenderedPage(page, { rootSelector?, uri })` from offline `lintRenderedHtml(html, uri)`, scoping both `AxeBuilder.include()` and every XVX DOM collector (including nested open shadow roots and `<slot>` elements) without navigating, resizing, mutating SVG transforms, leaking `message` listeners, or closing the caller's page, while restoring preloaded `window.axe` descriptors.
  - Published Node-compatible ESM + standalone `.d.ts` subpath export `xvx-lint/playwright` (`checkPage`, `checkFigure`) with `playwright >=1.60.0 <2.0.0` peer dependency compatible with standalone CLI installs, mechanical lint enforcement banning Bun-only APIs in `playwright.ts`, caller-owned trust model documentation in `SECURITY.md`, and a Node 24 tarball consumer smoke step in CI.
- **Live-verified recipes (`docs/RECIPES.md`, `README.md`, `apps/xvx/README.md`):**
  - Added live-verified recipes for CLI batching/`stdin`, Matplotlib `rc_context({"svg.fonttype": "none"})` & `pytest-mpl`, Altair `to_json()`, R `svglite::stringSVG()`, R `vdiffr`, Quarto `post-render`, and Playwright Test.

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
