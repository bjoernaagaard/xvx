# XVX

[![CI](https://github.com/bjoernaagaard/xvx/actions/workflows/ci.yml/badge.svg)](https://github.com/bjoernaagaard/xvx/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/xvx-lint)](https://www.npmjs.com/package/xvx-lint) [![Docs](https://img.shields.io/badge/docs-GitHub%20Pages-1d4ed8)](https://bjoernaagaard.github.io/xvx/) [![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

XVX is an agent-first linter for data figures. It checks Vega-Lite specs, raw Vega specs, saved Jupyter notebook outputs, standalone HTML or SVG figures, and live Playwright pages or frames, reporting what failed, where it occurred, why it misleads readers, how to fix it, and the research citation behind the rule.

Read the full guides, visual before/after examples, and 19-rule catalog at **[bjoernaagaard.github.io/xvx](https://bjoernaagaard.github.io/xvx/)** (with agent-ready [`llms-full.txt`](https://bjoernaagaard.github.io/xvx/llms-full.txt)).

```mermaid
flowchart LR
    Inputs["Specs · .ipynb · HTML/SVG · Playwright Page/Frame"] --> Spec["@xvx/spec (Spectral + Vega)"]
    Inputs --> Render["@xvx/render (Playwright + axe-core)"]
    Spec --> Out["Text · JSON · SARIF 2.1.0"]
    Render --> Out
```

## Quickstart

```bash
# Lint a spec, notebook, or rendered figure directly with bunx
bunx xvx-lint check chart.vl.json
bunx xvx-lint check report.ipynb figure.svg --format sarif

# Or install the xvx command globally
bun add -g xvx-lint
xvx check chart.vl.json --profile strict
xvx rules --profile default
```

## Playwright Test (`xvx-lint/playwright`)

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

Both `checkPage` and `checkFigure` accept a Playwright `Page` or `Frame` (for iframes, Vitest Browser Mode, and Storybook). Review [SECURITY.md](SECURITY.md#caller-owned-page-audits) before auditing untrusted content.

## Documentation

- **Site:** [https://bjoernaagaard.github.io/xvx/](https://bjoernaagaard.github.io/xvx/)
- **Recipes:** [Python, R, Jupyter, Quarto, Playwright, Vitest & Storybook](https://bjoernaagaard.github.io/xvx/integrations/playwright/) (repo pointers: [docs/RECIPES.md](docs/RECIPES.md))
- **Rules & citations:** [19 built-in rules](https://bjoernaagaard.github.io/xvx/reference/rules/), [axe-core WCAG rules](https://bjoernaagaard.github.io/xvx/reference/axe-rules/), and [21 sources](https://bjoernaagaard.github.io/xvx/reference/bibliography/)
- **Security & releases:** [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md)

## Development

Requirements: Bun `>= 1.5.0`, Google Chrome (for Playwright `channel: "chrome"`), and `pre-commit >= 4.7.0` (`pre-commit install`).

```bash
bun run fix                    # Format (Oxfmt) and auto-fix lint (Oxlint)
bun run verify                 # Full core gate: fmt, lint, bun check, effect-tsgo, build, runtime tests
bun --filter @xvx/docs dev     # Preview documentation site locally
bun --filter @xvx/docs verify  # Build docs, validate links/llms.txt, run offline Chrome self-audit
```

Start with [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), [docs/CODING_RULES.md](docs/CODING_RULES.md), [docs/PACKAGE_LAYERS.md](docs/PACKAGE_LAYERS.md), and [REVIEW.md](REVIEW.md).

## License

MIT — see [LICENSE](LICENSE).
