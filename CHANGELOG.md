# Changelog

All notable changes to XVX are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
