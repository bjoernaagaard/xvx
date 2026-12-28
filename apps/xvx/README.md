# xvx-lint (`xvx`)

Agent-first linter for data figures — charts, tables, time-series, small multiples, maps, dashboards, and standalone SVGs — built on **Bun >= 1.5.0**, **Effect**, **Spectral**, **Vega / Vega-Lite**, **Playwright**, **axe-core**, **colorjs.io**, **culori**, and **rbush**.

Every diagnostic reports what failed, exact location (JSON line/column/path or CSS selector), why it matters, how to fix it, and the bibliographic citation behind the rule, with native **SARIF 2.1.0**, JSON, and text output.

## Requirements

- [Bun](https://bun.sh) `>= 1.5.0`
- Google Chrome (for rendered HTML/SVG inspection via Playwright `channel: "chrome"`)

## Install & Usage

```bash
# Run directly with bunx
bunx xvx-lint check chart.vl.json
bunx xvx-lint check report.html --profile publication --format sarif
bunx xvx-lint check figure.svg --profile accessibility --format json

# Or install globally to use the `xvx` command
bun add -g xvx-lint
xvx check chart.vl.json --profile strict
xvx rules --profile default
```

## Profiles

- `default` — core chart, color, map, time-series, layout, table, dashboard, and SVG accessibility rules.
- `analytical` — analytical accuracy rules including consistent small-multiple scales.
- `publication` — full editorial, typography, layout, and accessibility checks.
- `accessibility` — WCAG 2.2, SVG text contrast, CVD palettes, label overlap, and `axe-core` rules.
- `strict` — all rules enabled.

## Exit Codes

- `0`: no blocking (`error`) failures.
- `1`: one or more blocking (`error`) failures.
- `2`: invalid CLI usage.
- `3`: input read, parse, or engine execution failure.

## Repository & License

- Source & documentation: [github.com/bjoernaagaard/xvx](https://github.com/bjoernaagaard/xvx)
- License: MIT
