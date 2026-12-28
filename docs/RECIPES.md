# Polyglot and Playwright recipes

Every command and snippet below was verified against a packed `xvx-lint` tarball in clean-room projects. Each recipe assumes `xvx` is on `PATH` (for example after `bun add -g xvx-lint`, or by invoking `./node_modules/.bin/xvx` or `bunx xvx-lint`), along with Google Chrome for rendered HTML and SVG checks.

## CLI batching and standard input

`xvx check` accepts one or more file paths and `-` for standard input. Chrome launches lazily once per command only when at least one HTML or SVG input is present, so Vega-Lite specs pay zero browser startup cost.

Supported file extensions are `.vl.json`, `.json`, `.html`, `.htm`, and `.svg`. Unknown extensions fail with exit code `3`. Standard input (`-`) requires `--input-format <svg|html|vl.json>`, enforces strict UTF-8 and a 16 MiB limit, and defaults to `stdin.<format>` unless `--stdin-filename <name>` is given.

```bash
# Batch Vega-Lite specs and rendered figures in one invocation
xvx check chart.vl.json figure.svg report.html --format sarif

# Pipe standard input alongside files on disk
cat chart.vl.json | xvx check - figure.svg --input-format vl.json --stdin-filename piped.vl.json
```

When a batch mixes outcomes, exit precedence is `3 > 1 > 0`: any input, decode, or engine error exits `3`; otherwise any blocking (`error`) diagnostic exits `1`; otherwise `0`.

## Python Matplotlib and `pytest-mpl`

By default, Matplotlib sets `svg.fonttype = "path"`, which converts every glyph into `<path>` outlines with zero `<text>` elements in the SVG DOM. When `xvx` inspects a path-outlined SVG, label overlap and text contrast rules cannot run, so `render/uninspectable-figure` emits a `cantTell` notice.

Configure Matplotlib to keep labels inspectable and accessible:

- `plt.rc_context({"svg.fonttype": "none"})` keeps labels as real `<text>` elements.
- `metadata={"Title": "..."}` writes a root `<title>` child inside `<svg>` to satisfy `a11y/svg-img-alt`.

### Pipe a Matplotlib figure through standard input

```python
import io
import subprocess
import matplotlib.pyplot as plt

with plt.rc_context({"svg.fonttype": "none"}):
    fig, ax = plt.subplots(figsize=(4, 3))
    ax.bar(["A", "B", "C"], [10, 25, 18], color="#1f77b4")
    ax.set_title("Quarterly sales")

    buf = io.StringIO()
    fig.savefig(buf, format="svg", metadata={"Title": "Quarterly sales bar chart"})

result = subprocess.run(
    ["xvx", "check", "-", "--input-format", "svg", "--stdin-filename", "sales.svg"],
    input=buf.getvalue(),
    text=True,
    capture_output=True,
    check=False,
)
assert result.returncode == 0, result.stdout + result.stderr
```

Changing `ax.set_title("Quarterly sales", color="#dddddd")` causes `xvx` to exit `1` with `perception/svg-text-contrast`.

### Combine `pytest-mpl` image comparison with `xvx`

`pytest-mpl` compares PNG baselines after the test returns, while a small helper inside the test lints an SVG export with `svg.fonttype = "none"` before returning `fig`:

```python
import io
import subprocess
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pytest


def assert_xvx_clean(fig, *, title: str, filename: str) -> None:
    buf = io.StringIO()
    with plt.rc_context({"svg.fonttype": "none"}):
        fig.savefig(buf, format="svg", metadata={"Title": title})
    result = subprocess.run(
        ["xvx", "check", "-", "--input-format", "svg", "--stdin-filename", filename],
        input=buf.getvalue(),
        text=True,
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.mpl_image_compare
def test_sales_chart():
    fig, ax = plt.subplots(figsize=(4, 3))
    ax.bar(["A", "B", "C"], [10, 25, 18], color="#1f77b4")
    ax.set_title("Quarterly sales")
    assert_xvx_clean(fig, title="Quarterly sales bar chart", filename="sales.svg")
    return fig
```

Generate PNG baselines once, then run visual regression and figure linting together:

```bash
pytest --mpl-generate-path=baseline test_figures.py
pytest --mpl --mpl-baseline-path=baseline test_figures.py
```

## Python Altair (`chart.to_json()`)

Altair serializes directly to Vega-Lite JSON, so `xvx` checks specs with zero browser startup via `--input-format vl.json`:

```bash
python3 - <<'PY' | xvx check - --input-format vl.json --stdin-filename sales.vl.json
import altair as alt

data = alt.InlineData(
    values=[
        {"cat": "A", "val": 10},
        {"cat": "B", "val": 25},
        {"cat": "C", "val": 18},
    ]
)
chart = alt.Chart(data).mark_bar().encode(x="cat:N", y="val:Q")
print(chart.to_json())
PY
```

Truncating the y-axis domain (`y=alt.Y("val:Q", scale=alt.Scale(domain=[10, 30]))`, or unstacked `alt.Scale(zero=False)` with `stack=None`) causes `xvx` to exit `1` with `chart/bar-zero-baseline`.

## R `svglite::stringSVG()`

`svglite` emits real `<text>` elements, so `xvx` can inspect label geometry and contrast immediately. Because `svglite` omits a root `<title>`, insert one on `<svg>` so `a11y/svg-img-alt` passes:

```bash
Rscript -e '
svg <- svglite::stringSVG({
  barplot(c(A = 10, B = 25, C = 18), main = "Quarterly sales", col = "#1f77b4")
}, width = 5, height = 4)
svg <- sub("<svg([^>]*)>", "<svg\\1><title>Quarterly sales bar chart</title>", svg)
cat(svg)
' | xvx check - --input-format svg --stdin-filename r-sales.svg
```

Setting `col.main = "#dddddd"` causes `xvx` to exit `1` with `perception/svg-text-contrast`.

## R `vdiffr` snapshots

`vdiffr::expect_doppelganger()` accepts a custom `writer` function. Wrapping `vdiffr::write_svg()` adds a root `<title>` to every snapshot SVG stored under `tests/testthat/_snaps/`:

```r
library(testthat)
library(ggplot2)

write_accessible_svg <- function(plot, file, title = "") {
  vdiffr::write_svg(plot, file, title)
  svg <- paste(readLines(file, warn = FALSE), collapse = "\n")
  label <- if (nzchar(title)) title else "Plot figure"
  svg <- sub("<svg([^>]*)>", sprintf("<svg\\1><title>%s</title>", label), svg)
  writeLines(svg, file)
}

test_that("sales chart snapshot is clean", {
  p <- ggplot(data.frame(cat = c("A", "B", "C"), val = c(10, 25, 18)), aes(cat, val)) +
    geom_col(fill = "#1f77b4") +
    labs(title = "Quarterly sales", x = "Category", y = "Revenue") +
    theme_minimal(base_size = 12) +
    theme(axis.title.x = element_text(margin = margin(t = 8)))
  vdiffr::expect_doppelganger("clean-sales", p, writer = write_accessible_svg)
})
```

Run `testthat` with `NOT_CRAN=true` so `vdiffr` writes and checks snapshots, then batch-lint the generated SVGs with `xvx`:

```bash
NOT_CRAN=true Rscript -e 'testthat::test_dir("tests/testthat")'
xvx check tests/testthat/_snaps/plots/*.svg
```

Adding `plot.title = element_text(colour = "#dddddd")` fails `xvx check` with exit `1` and `perception/svg-text-contrast`.

## Quarto `post-render`

Set `embed-resources: true` in HTML documents so Quarto inlines styles and scripts into the rendered HTML file. Without `embed-resources: true`, Quarto references external files under `site_libs/`, which `xvx`'s offline browser blocks and reports as `render/offline-resource-blocked`.

`_quarto.yml`:

```yaml
project:
  type: default
  output-dir: _site
  post-render:
    - xvx check _site/index.html
```

`index.qmd`:

```markdown
---
title: "Sales report"
format:
  html:
    embed-resources: true
---

<figure>
  <svg role="img" aria-label="Quarterly sales" width="320" height="80" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="320" height="80" fill="#ffffff" />
    <text x="16" y="44" fill="#111111" font-size="16">Quarterly sales: 25M</text>
  </svg>
</figure>
```

Run `quarto render`. A clean figure exits `0`; changing the text fill to `#dddddd` aborts `quarto render` with exit `1` and `perception/svg-text-contrast`. Quarto runs `post-render` command strings directly by splitting on whitespace, so list each output HTML path on the `xvx check` line to batch multiple pages.

## Playwright Test (`xvx-lint/playwright`)

`xvx-lint/playwright` exports `checkPage(page, options?)` and `checkFigure(page, rootSelector, options?)` as Node-compatible ESM with TypeScript declarations. Both functions resolve to `readonly Diagnostic[]` (including blocking errors) so tests assert on the returned array; they reject with `RenderLintError` only when an audit cannot run (empty, invalid, or unmatched `rootSelector`, a closed page, or a timeout beyond 15 seconds).

### Peer dependency and `Page` type alignment

`xvx-lint` declares `playwright >=1.60.0 <2.0.0` as a peer dependency. On a fresh `npm install` where `package.json` pins an older `@playwright/test` (for example `1.60.0`) without listing `playwright`, npm installs the latest `playwright` at the top level for `xvx-lint` while `@playwright/test` keeps a nested older copy, causing duplicate `Page` types in TypeScript. Pin `playwright` to the exact same version as `@playwright/test` in `package.json` to keep a single copy:

```bash
npm install --save-dev @playwright/test playwright xvx-lint
```

### Example Playwright Test spec

`playwright.config.mjs`:

```js
import { defineConfig } from "@playwright/test";

export default defineConfig({
  use: {
    channel: "chrome",
  },
});
```

`figure.spec.ts`:

```ts
import { expect, test } from "@playwright/test";
import { checkFigure, checkPage } from "xvx-lint/playwright";

const HTML = `<!doctype html>
<html lang="en">
  <head><title>Figures</title></head>
  <body style="background:#ffffff;margin:0">
    <main>
      <h1>Quarterly figures</h1>
      <section id="clean-figure">
        <svg role="img" aria-label="Clean chart" width="240" height="60">
          <text x="12" y="34" fill="#111111" font-size="16">Revenue: 25M</text>
        </svg>
      </section>
      <section id="bad-figure">
        <svg role="img" aria-label="Low contrast chart" width="240" height="60">
          <text x="12" y="34" fill="#dddddd" font-size="16">Revenue: 25M</text>
        </svg>
      </section>
    </main>
  </body>
</html>`;

test("clean figure has no blocking diagnostics", async ({ page }) => {
  await page.setContent(HTML);
  const diagnostics = await checkFigure(page, "#clean-figure");
  const errors = diagnostics.filter(
    (d) => d.outcome === "failed" && d.severity === "error"
  );
  expect(errors).toEqual([]);
});

test("bad figure reports perception/svg-text-contrast", async ({ page }) => {
  await page.setContent(HTML);
  const diagnostics = await checkPage(page, { rootSelector: "#bad-figure" });
  expect(diagnostics.map((d) => d.ruleId)).toContain(
    "perception/svg-text-contrast"
  );
});
```

Run `npx playwright test`. Because `checkPage` and `checkFigure` audit a caller-owned browser context, review [SECURITY.md](../SECURITY.md#caller-owned-page-audits) before auditing untrusted content.
