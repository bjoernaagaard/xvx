# XVX

Agent-first linter for data figures — charts, tables, time-series, small multiples, maps, dashboards, and standalone SVGs — built on **Bun >= 1.5.0**, **Effect 4.2.2**, **Spectral**, **Vega / Vega-Lite**, **Playwright**, **axe-core**, **colorjs.io**, **culori**, and **rbush**.

XVX combines off-the-shelf static, runtime, perceptual, and accessibility engines rather than bespoke parsers or custom rule languages. Every diagnostic states what failed, why it matters, how to fix it, and the bibliographic citation behind the rule, with native **SARIF 2.1.0**, JSON, and human-readable text output.

## Requirements

- Bun `>= 1.5.0`
- Google Chrome (for Playwright `channel: "chrome"` rendered HTML/SVG inspection)
- `pre-commit >= 4.7.0` (run `pre-commit install` in fresh clones to enable both `pre-commit` and `pre-push` hooks)

## Native Bun 1.5.0 commands

```bash
bun run verify
```

`verify` runs the full gate:

1. `bun fmt --check` (native Oxfmt via `oxfmt.config.ts` and `ultracite/oxfmt`)
2. `bun lint --deny-warnings` (native Oxlint + type-aware via `ultracite/oxlint/core`, `anti-slop`, `@interfere/landmines`, and XVX package-graph policy)
3. `bun check -b` (native Bun TypeScript checker across every workspace project)
4. `bunx --bun effect-tsgo tsc -b --force` (strict Effect 4.2.2 diagnostics)
5. `bun run verify:build` (bundles `apps/xvx/dist/index.js`, `apps/xvx/dist/playwright.js`, and `apps/xvx/dist/playwright.d.ts`)
6. `bun test --parallel=4 --isolate=modules --timeout=30000` (unit, integration, and toolchain regression suites)

To format and apply safe lint fixes:

```bash
bun run fix
```

To build the CLI bundle:

```bash
bun run build
```

## CLI usage

Install from npm (once published) or run directly from a clone:

```bash
# Run via bunx or global install
bunx xvx-lint check chart.vl.json
bun add -g xvx-lint && xvx check chart.vl.json --profile strict --format sarif

# Batch multiple figures in one invocation (lazy shared Chrome for HTML/SVG)
xvx check chart.vl.json chart.vg.json report.html figure.svg --format sarif

# Check the saved outputs of a Jupyter notebook without executing it
xvx check report.ipynb

# Read from standard input (16 MiB cap, strict UTF-8)
cat chart.svg | xvx check - --input-format svg --stdin-filename sales.svg
cat chart.vl.json | xvx check - --input-format vl.json --stdin-filename sales.vl.json
cat report.ipynb | xvx check - --input-format ipynb --stdin-filename report.ipynb

# Or run the local bundle from this repository
bun apps/xvx/dist/index.js check figure.html
bun apps/xvx/dist/index.js check chart.svg --profile accessibility

# List built-in rules and citations for a profile
bun apps/xvx/dist/index.js rules --profile default
```

Supported file extensions are `.vl.json`, `.vg.json`, `.json`, `.ipynb`, `.html`, `.htm`, and `.svg`. Unknown extensions exit `3`. A `.json` file is checked as raw Vega when its `$schema` is a Vega v5 or v6 URL, and as Vega-Lite otherwise.

For `.ipynb` files, XVX checks the outputs saved in an `nbformat` 4 notebook and never executes cells. Diagnostics point to `report.ipynb#cell=1&output=0`, with 0-based indices.

When a rendered figure draws on `<canvas>`, embeds an SVG data URI in `<img>`, or outlines text as `<path>` glyphs with no visible `<text>` elements (such as Matplotlib's default `svg.fonttype = "path"`), or when a notebook output is saved only as a raster image, `render/uninspectable-figure` emits a `cantTell` notice.

Exit codes follow `3 > 1 > 0` precedence in multi-file batches: `0` when no blocking (`error`) failures occur, `1` when blocking lint failures occur, `2` on invalid CLI usage, and `3` on input read, unsupported extension, parse, or engine execution failures.

## Playwright integration (`xvx-lint/playwright`)

`xvx-lint/playwright` exports `checkPage` and `checkFigure` as Node-compatible ESM with TypeScript declarations for Playwright Test suites:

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

Use `checkPage(page, { rootSelector })` to audit a full page or pass `profile` and `uri` options. Both functions also accept a Playwright `Frame`, for figures inside iframes and for Vitest Browser Mode or Storybook tests. `xvx-lint` declares `playwright >=1.60.0 <2.0.0` as a peer dependency. When pinning an older `@playwright/test` on a fresh npm install without listing `playwright`, pin `playwright` to the same version in `package.json` to avoid duplicate `Page` types. See [SECURITY.md](SECURITY.md#caller-owned-page-audits) for the caller-owned browser trust model and [docs/RECIPES.md](docs/RECIPES.md) for live-verified Matplotlib, `pytest-mpl`, Altair, Jupyter, R `svglite`/`vdiffr`, Quarto, Playwright, Vitest, and Storybook recipes.

## Documentation

Start with [AGENTS.md](AGENTS.md) and [docs/CODING_RULES.md](docs/CODING_RULES.md).

1. [docs/RECIPES.md](docs/RECIPES.md): live-verified recipes for Python (Matplotlib, `pytest-mpl`, Altair), Jupyter notebooks, raw Vega, R (`svglite`, `vdiffr`), Quarto `post-render`, Playwright Test, Vitest Browser Mode, Storybook, CLI batching, and `stdin`.
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): two-engine design, zero-bespoke component choices, profiles, and SARIF 2.1.0 output.
3. [docs/PACKAGE_LAYERS.md](docs/PACKAGE_LAYERS.md): workspace DAG, entrypoints, type checks, and import bans.
4. [docs/RULE_DESIGN.md](docs/RULE_DESIGN.md): W3C ACT 1.1 rule structure, synthesized corpus methodology, profiles, and copyright boundaries.
5. [REVIEW.md](REVIEW.md) and [SECURITY.md](SECURITY.md): code review priorities and security boundaries.
6. [CHANGELOG.md](CHANGELOG.md): release history.

## License

MIT — see [LICENSE](LICENSE).
