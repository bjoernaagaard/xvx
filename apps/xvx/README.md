# xvx-lint (`xvx`)

Agent-first linter for data figures — charts, tables, time-series, small multiples, maps, dashboards, and standalone SVGs — built on **Bun >= 1.5.0**, **Effect**, **Spectral**, **Vega / Vega-Lite**, **Playwright**, **axe-core**, **colorjs.io**, **culori**, and **rbush**.

Every diagnostic reports what failed, exact location (JSON line/column/path or CSS selector), why it matters, how to fix it, and the bibliographic citation behind the rule, with native **SARIF 2.1.0**, JSON, and text output.

## Requirements

- [Bun](https://bun.sh) `>= 1.5.0` (for the `xvx` / `xvx-lint` CLI) or Node.js ESM (for the `xvx-lint/playwright` subpath)
- Google Chrome (for rendered HTML/SVG inspection via Playwright `channel: "chrome"`)
- Peer dependency: `playwright >=1.60.0 <2.0.0`

## Install & Usage

```bash
# Run directly with bunx
bunx xvx-lint check chart.vl.json
bunx xvx-lint check report.html --profile publication --format sarif
bunx xvx-lint check figure.svg --profile accessibility --format json

# Batch multiple figures in one invocation (lazy shared Chrome for HTML/SVG)
xvx check chart.vl.json chart.vg.json report.html figure.svg --format sarif

# Check the saved outputs of a Jupyter notebook without executing it
xvx check report.ipynb

# Pipe from standard input (16 MiB cap, strict UTF-8)
cat chart.svg | xvx check - --input-format svg --stdin-filename sales.svg
cat chart.vl.json | xvx check - --input-format vl.json --stdin-filename sales.vl.json
cat report.ipynb | xvx check - --input-format ipynb --stdin-filename report.ipynb

# Or install globally to use the `xvx` command
bun add -g xvx-lint
xvx check chart.vl.json --profile strict
xvx rules --profile default
```

Supported file extensions are `.vl.json`, `.vg.json`, `.json`, `.ipynb`, `.html`, `.htm`, and `.svg`. Unknown extensions exit `3`. A `.json` file is checked as raw Vega when its `$schema` is a Vega v5 or v6 URL, and as Vega-Lite otherwise.

For `.ipynb` files, XVX checks the outputs saved in an `nbformat` 4 notebook and never executes cells. Diagnostics point to `report.ipynb#cell=1&output=0`, with 0-based indices.

When a rendered figure uses `<canvas>`, an `<img src="data:image/svg+xml...">`, or path-outlined glyphs with no visible `<text>` elements (for example Matplotlib's default `svg.fonttype = "path"`), or a notebook output is saved only as a raster image, `render/uninspectable-figure` emits a `cantTell` notice.

## Playwright Test (`xvx-lint/playwright`)

`xvx-lint/playwright` exports `checkPage` and `checkFigure` for auditing caller-owned Playwright pages and frames:

```ts
import { expect, test } from "@playwright/test";
import { checkFigure } from "xvx-lint/playwright";

test("figure has no blocking diagnostics", async ({ page }) => {
  await page.goto("http://localhost:3000/report");
  const diagnostics = await checkFigure(page, "#sales-chart");
  const errors = diagnostics.filter(
    (d) => d.outcome === "failed" && d.severity === "error"
  );
  expect(errors).toEqual([]);
});
```

Use `checkPage(page, { rootSelector })` to audit a full page or pass `profile` and `uri` options. Both functions also accept a Playwright `Frame`, for figures inside iframes and for Vitest Browser Mode or Storybook tests. When pinning an older `@playwright/test` on a fresh npm install without listing `playwright`, pin `playwright` to the exact same version in `package.json` so npm resolves a single copy and avoids duplicate `Page` types. See the [caller-owned page security guide](https://github.com/bjoernaagaard/xvx/blob/main/SECURITY.md#caller-owned-page-audits) before auditing untrusted content.

## Profiles

- `default` — core chart, color, map, time-series, layout, table, dashboard, and SVG accessibility rules.
- `analytical` — analytical accuracy rules including consistent small-multiple scales.
- `publication` — full editorial, typography, layout, and accessibility checks.
- `accessibility` — WCAG 2.2, SVG text contrast, CVD palettes, label overlap, and `axe-core` rules.
- `strict` — all rules enabled.

## Exit Codes

In multi-file batches, exit precedence is `3 > 1 > 0`:

- `0`: no blocking (`error`) failures.
- `1`: one or more blocking (`error`) failures.
- `2`: invalid CLI usage.
- `3`: input read, unsupported extension, parse, or engine execution failure.

## Repository & License

- Recipes (Matplotlib, `pytest-mpl`, Altair, Jupyter, raw Vega, R `svglite`/`vdiffr`, Quarto, Playwright, Vitest, Storybook): [docs/RECIPES.md](https://github.com/bjoernaagaard/xvx/blob/main/docs/RECIPES.md)
- Source & documentation: [github.com/bjoernaagaard/xvx](https://github.com/bjoernaagaard/xvx)
- License: MIT
