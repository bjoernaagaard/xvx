# Security policy

## Supported versions

Only the latest `0.1.x` release and `main` receive security fixes.

## Reporting a vulnerability

Report vulnerabilities privately using [GitHub Private Vulnerability Reporting](https://github.com/bjoernaagaard/xvx/security/advisories/new) rather than opening a public issue. Include reproduction steps, the failing input or command, and the concrete security impact.

## Security boundaries

- **Untrusted figure inputs**: Vega-Lite JSON specifications, HTML documents, and SVG files passed to `xvx check` are treated as untrusted input.
- **Offline spec evaluation**: `@xvx/spec` configures Spectral with an empty offline `Resolver({ resolvers: {} })` (disabling remote/file `$ref` dereferencing) and passes an offline `vega.loader` to `new View(...)` that rejects both HTTP and local filesystem `data.url` loads (emitting `cantTell` rather than silently passing).
- **Sandboxed offline browser rendering**: `@xvx/render` launches headless Chrome with `chromiumSandbox: true` (OS sandbox enabled; never `--no-sandbox`), sets `offline: true` on every Playwright browser context, aborts all intercepted network requests (`context.route("**/*", ...)`), and bounds page evaluation with a 15-second `Effect.timeoutOrElse`.
- **JavaScript inside rendered HTML**: `axe-core` injects its audit script into the Playwright page context, so inline scripts inside an untrusted HTML document may still execute within Chrome's sandboxed, offline, time-bounded page context. Treat `xvx check` on untrusted HTML as local sandboxed analysis, not a multi-tenant service without additional OS isolation.
- **Schema boundary**: External JSON payloads are validated through `packages/core/src/schema/decode.ts` using Effect `Schema` (`Schema.Finite`, strict/lenient decoders) and Effect's native `SchemaIssue.makeFormatterStandardSchemaV1` without echoing rejected input values. Raw `JSON.parse` is banned in production code.
- **Supply-chain pins**: `bunfig.toml` enforces exact dependency pins and a 72-hour `minimumReleaseAge`, with explicit exemptions for fast-moving core toolchain packages (`@types/bun`, `ultracite`, `@interfere/landmines`, `effect`, `@effect/platform-bun`, `@effect/platform-node-shared`, `@effect/tsgo`). GitHub Actions workflows and `.pre-commit-config.yaml` pin external repos and actions to full commit SHAs with minimal per-job permissions (`contents: read` for CI; `contents: write` and `id-token: write` scoped strictly to release publishing and npm OIDC provenance).
- **Local reference corpus**: `/sources/` is strictly local and excluded by `.gitignore`, `.ignore`, and the `forbid-copyrighted-sources` pre-commit hook.
