# `@xvx/core` agent guide

Layer 0 portable domain core. Zero internal workspace dependencies, no DOM globals, no filesystem, no network, and no subprocesses.

## Ownership

- `src/catalog/`: CSL-JSON bibliography (`bibliography.csl.json`, `bibliography.ts`) and ACT-structured rule catalog (`rules.json`, `rules.ts`, `rules.test.ts`).
- `src/domain/`: diagnostic schemas (`diagnostic.ts`), OASIS SARIF 2.1.0 serializer (`sarif.ts`), WCAG/APCA/CVD color math via `colorjs.io` + `culori` (`color.ts`), and 2D overlap detection via `rbush` (`geometry.ts`).
- `src/schema/`: the repository's sole Effect `Schema` decoding chokepoint (`decode.ts`, `schema-decode-error.ts`) using Effect's native `SchemaIssue.makeFormatterStandardSchemaV1`.
- `src/testing/`: `effectTest` (`effect-test.ts`), the sole permitted `Effect.runPromise` edge.

## Rules

- Keep every module pure and browser/runtime-portable; external imports are allowlisted in `oxlint.policy.ts`.
- Whenever adding a rule to `src/catalog/rules.json`, verify its `sources` IDs exist in `bibliography.csl.json` via `bun test packages/core/src/catalog/rules.test.ts`.
