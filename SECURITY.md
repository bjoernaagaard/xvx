# Security policy

## Supported versions

Only the latest `0.2.x` release and `main` receive security fixes.

## Reporting a vulnerability

Report vulnerabilities privately using [GitHub Private Vulnerability Reporting](https://github.com/bjoernaagaard/xvx/security/advisories/new) rather than opening a public issue. Include reproduction steps, the failing input or command, and the concrete security impact.

## Security boundaries

- **Untrusted figure inputs**: Vega-Lite JSON specifications, HTML documents, and SVG files passed to `xvx check` are treated as untrusted input.
- **Offline spec evaluation**: `@xvx/spec` configures Spectral with an empty offline `Resolver({ resolvers: {} })` (disabling remote/file `$ref` dereferencing) and passes an offline `vega.loader` to `new View(...)` that rejects both HTTP and local filesystem `data.url` loads (emitting `cantTell` rather than silently passing).
- **Sandboxed offline browser rendering (XVX-owned browser)**: `xvx check` and `lintRenderedHtml` in `@xvx/render` launch headless Chrome with `chromiumSandbox: true` (OS sandbox enabled; never `--no-sandbox`), set `offline: true` on every Playwright browser context, abort all intercepted network requests (`context.route("**/*", ...)`), and bound page evaluation with a 15-second `Effect.timeoutOrElse`.
- **Caller-owned Playwright pages**: `checkPage` and `checkFigure` from `xvx-lint/playwright`, and `lintRenderedPage` in `@xvx/render`, audit a page that the caller already opened. They provide none of the browser isolation above. See [Caller-owned page audits](#caller-owned-page-audits).
- **JavaScript inside rendered HTML**: `axe-core` injects its audit script into the Playwright page context, so inline scripts inside an untrusted HTML document may still execute within Chrome's sandboxed, offline, time-bounded page context. Treat `xvx check` on untrusted HTML as local sandboxed analysis, not a multi-tenant service without additional OS isolation.
- **Schema boundary**: External JSON payloads are validated through `packages/core/src/schema/decode.ts` using Effect `Schema` (`Schema.Finite`, strict/lenient decoders) and Effect's native `SchemaIssue.makeFormatterStandardSchemaV1` without echoing rejected input values. Raw `JSON.parse` is banned in production code.
- **Supply-chain pins**: `bunfig.toml` enforces exact dependency pins and a 72-hour `minimumReleaseAge`, with explicit exemptions for fast-moving core toolchain packages (`@types/bun`, `ultracite`, `@interfere/landmines`, `effect`, `@effect/platform-bun`, `@effect/platform-node-shared`, `@effect/tsgo`). GitHub Actions workflows and `.pre-commit-config.yaml` pin external repos and actions to full commit SHAs with minimal per-job permissions (`contents: read` for CI; `contents: write` and `id-token: write` scoped strictly to release publishing and npm OIDC provenance).
- **Local reference corpus**: `/sources/` is strictly local and excluded by `.gitignore`, `.ignore`, and the `forbid-copyrighted-sources` pre-commit hook.

## Caller-owned page audits

**Before you audit untrusted content with `checkPage` or `checkFigure`, isolate the browser context yourself.** Use a sandboxed browser and a fresh context without credentials, set `offline: true`, and abort routes that the audit does not need. To have XVX apply its own isolation, save the figure to a file and run `xvx check` instead.

| Control | `xvx check` / `lintRenderedHtml` | `checkPage` / `checkFigure` / `lintRenderedPage` |
| --- | --- | --- |
| Browser launch flags and OS sandbox | XVX (`chromiumSandbox: true`) | Caller |
| Network and route isolation | XVX (`offline: true`, all routes aborted) | Caller |
| Navigation, CSP, cookies, and credentials | XVX (fresh context, no navigation to remote URLs) | Caller |
| Page and context lifecycle | XVX | Caller |
| 15-second audit timeout | XVX | XVX |

On a caller-owned page, XVX only:

- injects `axe-core` and restores any preloaded `window.axe` on the main frame. Child frames are not restored;
- runs read-only DOM queries. With `rootSelector`, it reports only content inside the matching elements but still reads their ancestors to resolve backgrounds;
- stops waiting after 15 seconds and rejects with `RenderLintError`. The timeout does not close the page or stop its scripts.

XVX never navigates, reroutes, or closes the caller's page. On a page with child frames, `axe-core` briefly opens and closes a blank page in the same context to merge results.

The audit runs in the page's own JavaScript context, so a hostile page can interfere with its result. Do not use a clean result from an untrusted page as a security decision.
