# `@xvx/docs` agent guide

Private Layer 2 documentation workspace built with Astro 7 and Starlight, published to GitHub Pages at `https://bjoernaagaard.github.io/xvx/`.

## Layer rules

- Production code (`astro.config.ts`, `src/content.config.ts`, `src/focusable-tables.ts`, `src/components/*.astro`) may import only `@xvx/core` internally plus the declared Astro and Starlight packages in `oxlint.policy.ts`.
- Tests (`src/docs.test.ts`) may also import `@xvx/render`, `@xvx/spec`, `effect`, `effect/testing`, and `playwright`.
- Neither `apps/xvx` nor any `packages/*` workspace may import `@xvx/docs`.
- Astro's own types pull `DOM` globals into `apps/docs`; `packages/render` remains the sole runtime package listing `"DOM"` in `tsconfig.json`.

## Verification

Run the full docs build and offline Chrome self-audit:

```bash
bun --filter @xvx/docs verify
```

Do not add a `"test"` script to `apps/docs/package.json`; package-level `bun run --filter "...@xvx/<pkg>" test` commands intentionally skip `@xvx/docs`.
