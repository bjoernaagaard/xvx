# Contributing to XVX

Start with [AGENTS.md](AGENTS.md), [docs/CODING_RULES.md](docs/CODING_RULES.md), and [REVIEW.md](REVIEW.md), or read the [Contributing guide](https://bjoernaagaard.github.io/xvx/security/contributing/).

## Setup and verification

```bash
bun install --frozen-lockfile
pre-commit install
bun run fix
bun run verify
```

When editing documentation under `apps/docs/` or catalog files under `packages/core/src/catalog/`, also run:

```bash
bun --filter @xvx/docs verify
```

## Boundaries

- Keep internal imports strictly downward across the five-workspace DAG (`docs/PACKAGE_LAYERS.md`).
- Adopt installed library APIs before adding custom helpers, and cite an upstream URL or `org/repo#123` on the same line of any `// Gap:` or `// Upstream:` comment.
- Never commit files from `/sources/` or copy passages from copyrighted reference texts.
