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
5. `bun run verify:build` (bundles `apps/xvx/dist/index.js`)
6. `bun test --parallel=8 --isolate=modules --timeout=30000` (unit, integration, and toolchain regression suites)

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

# Or run the local bundle from this repository
bun apps/xvx/dist/index.js check chart.vl.json
bun apps/xvx/dist/index.js check chart.vl.json --profile strict --format sarif

# Lint a rendered HTML figure, data table, dashboard, or standalone SVG
bun apps/xvx/dist/index.js check figure.html
bun apps/xvx/dist/index.js check chart.svg --profile accessibility

# List built-in rules and citations for a profile
bun apps/xvx/dist/index.js rules --profile default
```

Exit codes: `0` when no blocking (`error`) failures occur, `1` when blocking lint failures occur, `2` on invalid CLI usage, and `3` on input read, parse, or engine execution failures.

## Documentation

Start with [AGENTS.md](AGENTS.md) and [docs/CODING_RULES.md](docs/CODING_RULES.md).

1. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): two-engine design, zero-bespoke component choices, profiles, and SARIF 2.1.0 output.
2. [docs/PACKAGE_LAYERS.md](docs/PACKAGE_LAYERS.md): workspace DAG, entrypoints, type checks, and import bans.
3. [docs/RULE_DESIGN.md](docs/RULE_DESIGN.md): W3C ACT 1.1 rule structure, synthesized corpus methodology, profiles, and copyright boundaries.
4. [REVIEW.md](REVIEW.md) and [SECURITY.md](SECURITY.md): code review priorities and security boundaries.
5. [CHANGELOG.md](CHANGELOG.md): release history.

## License

MIT — see [LICENSE](LICENSE).
