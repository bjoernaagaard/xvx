# xvx-lint (`xvx`)

XVX is an agent-first linter for data figures. It checks Vega-Lite specs, raw Vega specs, saved Jupyter notebook outputs, standalone HTML or SVG figures, and caller-owned Playwright pages or frames, emitting actionable diagnostics with exact locations, fixes, and research citations in text, JSON, and OASIS SARIF 2.1.0.

Full documentation, visual rule examples, and polyglot recipes: **[https://bjoernaagaard.github.io/xvx/](https://bjoernaagaard.github.io/xvx/)** (agent index: [`llms-full.txt`](https://bjoernaagaard.github.io/xvx/llms-full.txt)).

## Requirements

- [Bun](https://bun.sh) `>= 1.5.0` (for the `xvx` / `xvx-lint` CLI) or Node.js ESM `>= 22` (for `xvx-lint/playwright`)
- Google Chrome (for rendered HTML and SVG inspection via Playwright `channel: "chrome"`)
- Peer dependency: `playwright >=1.60.0 <2.0.0`

## Install & CLI usage

```bash
# Run directly with bunx
bunx xvx-lint check chart.vl.json
bunx xvx-lint check report.ipynb figure.svg --profile publication --format sarif

# Pipe from standard input (16 MiB cap, strict UTF-8)
cat chart.svg | xvx check - --input-format svg --stdin-filename sales.svg
cat chart.vl.json | xvx check - --input-format vl.json --stdin-filename sales.vl.json

# Or install globally for the xvx command
bun add -g xvx-lint
xvx check chart.vl.json --profile strict
xvx rules --profile default
```

Supported extensions are `.vl.json`, `.vg.json`, `.json`, `.ipynb`, `.html`, `.htm`, and `.svg`. Unknown extensions exit `3`. A `.json` file runs as raw Vega when `$schema` uses a Vega v5 or v6 URL, and as Vega-Lite otherwise.

For `.ipynb` files, XVX reads saved `nbformat` 4 outputs without executing cells and reports locations as `report.ipynb#cell=1&output=0` (0-based). Path-outlined SVGs (such as Matplotlib's default `svg.fonttype = "path"`), `<canvas>` charts, SVG data-URI images, and raster-only notebook outputs emit a non-blocking `cantTell` `render/uninspectable-figure` notice.

## Playwright Test (`xvx-lint/playwright`)

`xvx-lint/playwright` exports `checkPage` and `checkFigure` for caller-owned Playwright `Page` or `Frame` targets (Playwright Test, Vitest Browser Mode, and Storybook):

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

When pinning an older `@playwright/test` without listing `playwright`, pin `playwright` to the exact same version in `package.json` to prevent duplicate `Page` types. Review the [caller-owned page security guide](https://github.com/bjoernaagaard/xvx/blob/main/SECURITY.md#caller-owned-page-audits) before auditing untrusted content.

## Profiles & Exit Codes

- **Profiles:** `default`, `analytical`, `publication`, `accessibility`, `strict`.
- **Exit codes (`3 > 1 > 0` precedence in batches):** `0` (no blocking errors), `1` (blocking lint failures), `2` (invalid CLI usage), `3` (input, parse, or engine failure).

## Links & License

- Documentation & 19-rule catalog: [https://bjoernaagaard.github.io/xvx/](https://bjoernaagaard.github.io/xvx/)
- Recipes: [https://bjoernaagaard.github.io/xvx/integrations/playwright/](https://bjoernaagaard.github.io/xvx/integrations/playwright/) ([docs/RECIPES.md](https://github.com/bjoernaagaard/xvx/blob/main/docs/RECIPES.md))
- Source: [https://github.com/bjoernaagaard/xvx](https://github.com/bjoernaagaard/xvx)
- License: MIT
